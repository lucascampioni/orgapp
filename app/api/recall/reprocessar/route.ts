import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { criarTranscriptAssincrono, getTranscriptIdFromBot, getTranscriptText } from "@/lib/recall";
import { summarize, extractVocabulario, extractFeedbackProfessor } from "@/lib/resumo-ia";

/**
 * Roda a extração de IA de novo pra uma aula já gravada (ex: quando o
 * resultado saiu inconsistente da primeira vez). Usa a sessão normal do
 * professor (não o client admin) - a própria RLS garante que só dá pra
 * reprocessar aula da própria conta. Substitui vocabulário e erros da aula
 * (evita duplicar se rodar mais de uma vez) e atualiza resumo/tópicos/
 * pontos/sugestão; NÃO mexe em tarefas_aula, pra não perder o estado de
 * "concluída" que o professor já tenha marcado.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  const { aulaId } = (await request.json()) as { aulaId?: string };
  if (!aulaId) {
    return NextResponse.json({ error: "aulaId é obrigatório" }, { status: 400 });
  }

  const { data: aula, error: fetchError } = await supabase
    .from("aulas")
    .select("id, aluno_id, professor_id, recall_bot_id, transcript_parcial, alunos(nome)")
    .eq("id", aulaId)
    .single();

  if (fetchError || !aula) {
    return NextResponse.json({ error: "Aula não encontrada" }, { status: 404 });
  }
  if (!aula.recall_bot_id) {
    return NextResponse.json({ error: "Essa aula não tem gravação com IA" }, { status: 400 });
  }

  const { data: professor } = await supabase
    .from("professores")
    .select("nome")
    .eq("id", aula.professor_id)
    .maybeSingle();
  const professorNome = professor?.nome?.trim() || "o professor";
  // O embed "alunos(nome)" do PostgREST às vezes vem como objeto, às vezes
  // como array de 1 item, dependendo do cliente/contexto - trata os dois.
  const alunoEmbed = aula.alunos as { nome: string } | { nome: string }[] | null;
  const alunoNome = (Array.isArray(alunoEmbed) ? alunoEmbed[0] : alunoEmbed)?.nome?.trim() || "o aluno";

  // Fonte principal: o texto capturado ao vivo via webhook em tempo real
  // (ver app/api/recall/realtime-transcript) - é o que o provedor aceito
  // nessa conta (gladia_v2_streaming) deixa disponível, já que ele não gera
  // um transcript pronto pra buscar depois. Só cai no caminho antigo
  // (buscar um transcript_id pronto, ou disparar um assíncrono numa
  // gravação existente) se não tiver nada capturado ao vivo - ex: aula
  // gravada antes dessa mudança existir.
  let transcript = aula.transcript_parcial ?? "";

  if (!transcript.trim()) {
    let transcriptId: string | null;
    let recordingId: string | null;
    let statusCode: string | null;
    let statusMessage: string | null;
    try {
      ({ transcriptId, recordingId, statusCode, statusMessage } = await getTranscriptIdFromBot(
        aula.recall_bot_id,
      ));
    } catch (err) {
      console.error("Falha ao buscar transcript_id do bot", err);
      const detail = err instanceof Error ? err.message : String(err);
      return NextResponse.json({ error: `Falha ao buscar transcript: ${detail}` }, { status: 502 });
    }
    if (!transcriptId) {
      if (recordingId && statusCode === "done") {
        try {
          await criarTranscriptAssincrono(recordingId);
          // 400 (não 2xx) de propósito: res.ok precisa ser false pra essa
          // mensagem aparecer pro usuário - o código no front só lê
          // body.error quando a resposta não é "ok" (ver reprocessarAula
          // em AlunoPerfil.tsx/CalendarioView.tsx), senão ela chamaria
          // refreshAula e sumiria com a mensagem sem o usuário ver.
          return NextResponse.json(
            {
              error:
                "Essa gravação nunca tinha pedido uma transcrição processável - acabei de pedir agora. Tenta reprocessar de novo em alguns minutos.",
            },
            { status: 400 },
          );
        } catch (err) {
          console.error("Falha ao disparar transcript assíncrono da gravação existente", err);
        }
      }

      // status_changes dá um motivo de verdade em vez de um "não achei"
      // cego - ex: bot ainda gravando, call terminou mas transcrição ainda
      // processando, ou deu erro fatal (nesse caso o motivo aparece aqui).
      const motivo =
        statusCode === "fatal"
          ? `o bot teve um erro na Recall.ai${statusMessage ? `: ${statusMessage}` : ""}`
          : statusCode
            ? `status atual do bot na Recall.ai: "${statusCode}"${statusMessage ? ` (${statusMessage})` : ""} - a transcrição pode ainda estar processando`
            : "não consegui ler o status do bot na Recall.ai";
      return NextResponse.json(
        {
          error: `Ainda não achei um transcript pronto pra essa gravação (${motivo}). Tenta de novo em alguns minutos.`,
        },
        { status: 400 },
      );
    }

    try {
      transcript = await getTranscriptText(transcriptId);
    } catch (err) {
      console.error("Falha ao buscar transcript", err);
      const detail = err instanceof Error ? err.message : String(err);
      return NextResponse.json({ error: `Falha ao buscar transcript: ${detail}` }, { status: 502 });
    }
  }

  if (!transcript.trim()) {
    return NextResponse.json({ error: "Transcript vazio" }, { status: 400 });
  }

  let resultado;
  let vocabulario;
  let feedbackProfessor;
  try {
    [resultado, vocabulario, feedbackProfessor] = await Promise.all([
      summarize(transcript, professorNome, alunoNome),
      extractVocabulario(transcript),
      extractFeedbackProfessor(transcript, professorNome, alunoNome),
    ]);
  } catch (err) {
    console.error("Falha ao gerar resumo com IA", err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: `Falha ao gerar resumo: ${detail}` }, { status: 502 });
  }

  const { error: updateError } = await supabase
    .from("aulas")
    .update({
      resumo_ia: resultado.resumo,
      topicos: resultado.topicos ?? [],
      pontos_positivos: resultado.pontos_positivos ?? [],
      pontos_melhorar: resultado.pontos_melhorar ?? [],
      sugestao_ia: resultado.sugestao || null,
    })
    .eq("id", aula.id);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  if (aula.aluno_id) {
    await supabase.from("vocabulario").delete().eq("aula_id", aula.id);
    if (vocabulario.length > 0) {
      const { error: vocabError } = await supabase.from("vocabulario").insert(
        vocabulario.map((v) => ({
          aluno_id: aula.aluno_id,
          aula_id: aula.id,
          professor_id: aula.professor_id,
          termo: v.termo,
          significado: v.significado ?? null,
          exemplo: v.exemplo ?? null,
        })),
      );
      if (vocabError) {
        return NextResponse.json({ error: vocabError.message }, { status: 500 });
      }
    }

    await supabase.from("erros_aula").delete().eq("aula_id", aula.id);
    const erros = resultado.erros ?? [];
    if (erros.length > 0) {
      const { error: errosError } = await supabase.from("erros_aula").insert(
        erros.map((e) => ({
          aluno_id: aula.aluno_id,
          aula_id: aula.id,
          professor_id: aula.professor_id,
          frase_original: e.frase_original,
          correcao: e.correcao ?? null,
          explicacao: e.explicacao ?? null,
          categoria: e.categoria,
        })),
      );
      if (errosError) {
        return NextResponse.json({ error: errosError.message }, { status: 500 });
      }
    }
  }

  await supabase.from("feedback_professor_aula").delete().eq("aula_id", aula.id);
  if (feedbackProfessor.length > 0) {
    const { error: feedbackError } = await supabase.from("feedback_professor_aula").insert(
      feedbackProfessor.map((texto) => ({
        aula_id: aula.id,
        professor_id: aula.professor_id,
        texto,
      })),
    );
    if (feedbackError) {
      return NextResponse.json({ error: feedbackError.message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}
