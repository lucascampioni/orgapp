import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { extractTranscriptoRealtime } from "@/lib/recall";

/**
 * Recebe cada trecho de transcrição ao vivo (recording_config.realtime_endpoints
 * em createBot(), ver lib/recall.ts pro motivo de capturar assim em vez de
 * pedir um transcript pronto no final). Chega um evento por trecho de fala
 * já finalizado (evento "transcript.data" - não assinamos pra
 * "transcript.partial_data", que traria texto ainda mudando).
 *
 * Diferente do webhook de status do bot (app/api/recall/webhook), não
 * achamos confirmação de que esses eventos vêm assinados (Svix ou outro) -
 * por isso a proteção aqui é só o "segredo" na query string (comparado com
 * RECALL_WEBHOOK_SECRET), configurado na própria URL em createBot().
 */
export async function POST(request: NextRequest) {
  try {
    return await handlePost(request);
  } catch (err) {
    console.error("Erro não tratado no webhook de transcrição em tempo real", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

async function handlePost(request: NextRequest) {
  const segredo = request.nextUrl.searchParams.get("segredo");
  if (!process.env.RECALL_WEBHOOK_SECRET || segredo !== process.env.RECALL_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const payload = (await request.json()) as unknown;
  const trecho = extractTranscriptoRealtime(payload);
  if (!trecho) {
    return NextResponse.json({ ok: true, skipped: "evento sem texto" });
  }

  const supabase = createAdminClient();
  const linha = `${trecho.falante ? `${trecho.falante}: ` : ""}${trecho.texto}\n`;
  const { error } = await supabase.rpc("acrescentar_transcript_parcial", {
    p_bot_id: trecho.botId,
    p_texto: linha,
  });
  if (error) {
    console.error("Falha ao acrescentar transcript_parcial", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
