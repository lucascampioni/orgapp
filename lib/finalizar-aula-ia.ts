import type { createAdminClient } from "@/lib/supabase/admin";
import {
  summarize,
  extractVocabulario,
  extractTarefas,
  extractFeedbackProfessor,
  type ResumoIA,
  type VocabularioItem,
  type TarefaGerada,
} from "@/lib/resumo-ia";

/**
 * Roda a análise de IA (resumo, tópicos, pontos, sugestão, tarefas,
 * vocabulário, erros do aluno e feedback de fala do professor) a partir de
 * um transcrito já em mãos, e salva tudo na aula. Usado tanto no fluxo
 * antigo (transcript.done, texto baixado da Recall.ai) quanto no novo
 * (texto acumulado ao vivo em aulas.transcript_parcial, ver
 * app/api/recall/realtime-transcript) - a origem do texto muda, o que
 * fazer com ele depois de obtido não.
 *
 * professorNome/alunoNome são obrigatórios pra IA separar corretamente
 * quem disse o quê na transcrição (que vem no formato "Nome: fala") -
 * sem isso ela tende a atribuir qualquer deslize de fala ao aluno, só por
 * ser uma aula de inglês, mesmo quando foi o professor quem falou.
 */
export async function finalizarAulaComTranscript(
  supabase: ReturnType<typeof createAdminClient>,
  aula: { id: string; aluno_id: string | null; professor_id: string },
  transcript: string,
  professorNome: string,
  alunoNome: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  if (!transcript.trim()) {
    return { ok: false, erro: "transcript vazio" };
  }

  let resumo: string;
  let tarefas: TarefaGerada[];
  let vocabulario: VocabularioItem[];
  let topicos: string[];
  let erros: ResumoIA["erros"];
  let pontosPositivos: string[];
  let pontosMelhorar: string[];
  let sugestao: string;
  let feedbackProfessor: string[];
  try {
    const [result, vocab, tarefasGeradas, feedback] = await Promise.all([
      summarize(transcript, professorNome, alunoNome),
      extractVocabulario(transcript),
      extractTarefas(transcript),
      extractFeedbackProfessor(transcript, professorNome, alunoNome),
    ]);
    resumo = result.resumo;
    tarefas = tarefasGeradas;
    vocabulario = vocab;
    topicos = result.topicos ?? [];
    erros = result.erros ?? [];
    pontosPositivos = result.pontos_positivos ?? [];
    pontosMelhorar = result.pontos_melhorar ?? [];
    sugestao = result.sugestao ?? "";
    feedbackProfessor = feedback;
  } catch (err) {
    console.error("Falha ao gerar resumo com IA", err);
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, erro: `Falha ao gerar resumo: ${detail}` };
  }

  const { error: updateError } = await supabase
    .from("aulas")
    .update({
      resumo_ia: resumo,
      topicos,
      pontos_positivos: pontosPositivos,
      pontos_melhorar: pontosMelhorar,
      sugestao_ia: sugestao || null,
    })
    .eq("id", aula.id);

  if (updateError) {
    console.error("Falha ao salvar resumo_ia", updateError);
  }

  if (tarefas.length > 0) {
    const { error: insertError } = await supabase.from("tarefas_aula").insert(
      tarefas.map((t) => ({
        aula_id: aula.id,
        descricao: t.descricao,
        tipo: t.tipo,
        opcoes: t.tipo === "multipla_escolha" ? t.opcoes ?? null : null,
        resposta_correta: t.tipo === "multipla_escolha" ? t.resposta_correta ?? null : null,
      })),
    );
    if (insertError) {
      console.error("Falha ao salvar tarefas_aula", insertError);
    }
  }

  // Só dá pra registrar vocabulário se a aula estiver ligada a um aluno
  // (aulas antigas, de antes dessa coluna existir, podem não ter).
  if (vocabulario.length > 0 && aula.aluno_id) {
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
      console.error("Falha ao salvar vocabulario", vocabError);
    }
  }

  if (erros.length > 0 && aula.aluno_id) {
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
      console.error("Falha ao salvar erros_aula", errosError);
    }
  }

  if (feedbackProfessor.length > 0) {
    const { error: feedbackError } = await supabase.from("feedback_professor_aula").insert(
      feedbackProfessor.map((texto) => ({
        aula_id: aula.id,
        professor_id: aula.professor_id,
        texto,
      })),
    );
    if (feedbackError) {
      console.error("Falha ao salvar feedback_professor_aula", feedbackError);
    }
  }

  return { ok: true };
}
