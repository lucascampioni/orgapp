import { NextResponse, type NextRequest } from "next/server";
import { Webhook } from "standardwebhooks";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  deleteBotMedia,
  extractBotId,
  extractTranscriptId,
  getTranscriptIdFromBot,
  getTranscriptText,
} from "@/lib/recall";
import { finalizarAulaComTranscript } from "@/lib/finalizar-aula-ia";

export async function POST(request: NextRequest) {
  try {
    return await handlePost(request);
  } catch (err) {
    // Rede de segurança: sem isso, uma exceção não tratada vira um 500 com
    // corpo vazio (o Recall.ai não mostra nada útil no Message Log).
    console.error("Erro não tratado no webhook do Recall.ai", err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: `Erro interno: ${detail}` }, { status: 500 });
  }
}

async function handlePost(request: NextRequest) {
  // O Recall.ai assina os webhooks no padrão Standard Webhooks/Svix (o
  // "Verification Secret" no formato whsec_... do dashboard deles). O corpo
  // precisa ser lido como texto puro para a assinatura bater.
  const rawBody = await request.text();

  let payload: unknown;
  try {
    const wh = new Webhook(process.env.RECALL_WEBHOOK_SECRET!);
    payload = wh.verify(rawBody, {
      "webhook-id": request.headers.get("webhook-id") ?? "",
      "webhook-timestamp": request.headers.get("webhook-timestamp") ?? "",
      "webhook-signature": request.headers.get("webhook-signature") ?? "",
    });
  } catch (err) {
    console.error("Assinatura de webhook do Recall.ai inválida", err);
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const botId = extractBotId(payload);
  if (!botId) {
    return NextResponse.json({ error: "Payload sem bot id" }, { status: 400 });
  }

  const supabase = createAdminClient();

  const { data: aula, error: fetchError } = await supabase
    .from("aulas")
    .select("id, aluno_id, professor_id, resumo_ia, transcript_parcial, alunos(nome)")
    .eq("recall_bot_id", botId)
    .single();

  if (fetchError || !aula) {
    console.error("Aula não encontrada para o bot", botId, fetchError);
    return NextResponse.json({ error: "Aula não encontrada" }, { status: 404 });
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

  if (aula.resumo_ia) {
    return NextResponse.json({ ok: true, skipped: "aula já tem resumo" });
  }

  // Caminho antigo: só o evento transcript.done carrega o id de um
  // transcript pronto pra buscar (provedores assíncronos). O provedor
  // aceito nessa conta (gladia_v2_streaming, ver lib/recall.ts) nunca gera
  // esse evento - a transcrição é capturada ao vivo à parte (ver
  // app/api/recall/realtime-transcript) e acumulada em
  // aulas.transcript_parcial. Então, sem transcript_id, checamos se o bot
  // já terminou e usamos esse texto acumulado em vez de esperar um
  // transcript_id que nunca vai chegar.
  const transcriptId = extractTranscriptId(payload);
  let transcript: string;

  if (transcriptId) {
    try {
      transcript = await getTranscriptText(transcriptId);
    } catch (err) {
      console.error("Falha ao buscar transcript", err);
      return NextResponse.json({ error: "Falha ao buscar transcript" }, { status: 502 });
    }
  } else {
    let statusCode: string | null;
    try {
      ({ statusCode } = await getTranscriptIdFromBot(botId));
    } catch (err) {
      console.error("Falha ao checar status do bot", err);
      return NextResponse.json({ ok: true, skipped: "falha ao checar status do bot" });
    }
    if (statusCode !== "done") {
      return NextResponse.json({ ok: true, skipped: "bot ainda não terminou" });
    }
    transcript = aula.transcript_parcial ?? "";
  }

  if (!transcript.trim()) {
    return NextResponse.json({ ok: true, skipped: "transcript vazio" });
  }

  const resultado = await finalizarAulaComTranscript(supabase, aula, transcript, professorNome, alunoNome);
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.erro }, { status: 502 });
  }

  try {
    await deleteBotMedia(botId);
  } catch (err) {
    // Não falha o webhook por isso - a análise já foi salva, isso é só
    // limpeza de custo/armazenamento no lado do Recall.ai.
    console.error("Falha ao apagar mídia do bot no Recall.ai", err);
  }

  return NextResponse.json({ ok: true });
}
