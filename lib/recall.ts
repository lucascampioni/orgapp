/**
 * Integração com a API do Recall.ai (bot que entra numa reunião do Meet e
 * transcreve - sem gravar vídeo, ver video_mixed_mp4 em createBot()).
 *
 * IMPORTANTE: este arquivo foi escrito a partir do conhecimento geral da
 * API do Recall.ai, sem acesso à documentação ao vivo no momento em que
 * foi escrito. Antes de confiar nisso em produção, confira em
 * https://docs.recall.ai se os endpoints, o header de autenticação e o
 * formato do payload do webhook batem com o que está aqui — em especial:
 *   - POST /api/v1/bot/ (criar o bot) e o formato do corpo da resposta
 *   - GET /api/v1/bot/{id}/transcript/ e o formato dos segmentos
 *   - o payload que o Recall envia pro webhook quando a transcrição termina
 *   - o payload do evento "transcript.data" de recording_config.realtime_endpoints
 *     (docs.recall.ai/docs/bot-real-time-transcription) - usado em
 *     extractTranscriptoRealtime() pra capturar a transcrição ao vivo, já
 *     que o provedor aceito nessa conta (gladia_v2_streaming) não deixa um
 *     transcript pronto pra buscar depois da call
 * Teste com uma reunião real antes de usar de verdade.
 */

// A API do Recall.ai é dividida por região (a chave só funciona na região
// em que a conta foi criada). Configure RECALL_REGION se sua conta não for
// us-west-2 — a região da sua conta aparece na própria URL do dashboard
// (ex: https://us-west-2.recall.ai/dashboard/...) ou no erro 401 da API.
const RECALL_REGION = process.env.RECALL_REGION || "us-west-2";
const RECALL_API_BASE = `https://${RECALL_REGION}.recall.ai/api/v1`;

function authHeaders() {
  return {
    Authorization: `Token ${process.env.RECALL_API_KEY}`,
    "Content-Type": "application/json",
  };
}

/**
 * joinAt (ISO 8601) agenda o bot pra entrar sozinho nesse horário em vez de
 * entrar imediatamente - usa o campo nativo de agendamento da Recall.ai.
 * Escrito sem acesso à doc ao vivo (mesma ressalva do topo do arquivo); se
 * a Recall recusar o campo, o erro 400 devolvido aqui deve dizer o nome
 * certo do campo.
 *
 * PROVEDOR DE TRANSCRIÇÃO - histórico de por que é "gladia_v2_streaming":
 * tentamos "gladia_v2_async_transcription" (deixaria um transcript pronto
 * pra buscar depois da call) e a API recusou com 400, devolvendo a lista
 * EXATA de provedores aceitos nessa conta - nenhuma variante assíncrona da
 * Gladia está nela. Tentamos "assembly_ai_async_chunked" (está na lista),
 * mas exige uma conta própria na AssemblyAI com credencial configurada no
 * dashboard da Recall.ai, e o cliente não tinha isso configurado, além de
 * não ter o "code_switching" (troca de idioma no meio da fala) que a
 * Gladia tem e que o cliente queria manter. Resultado: ficamos com
 * "gladia_v2_streaming" (tempo real, aceito nessa conta, sem precisar de
 * conta externa) - mas esse provedor NÃO deixa nada gravado pra buscar
 * depois (bot.recordings[].media_shortcuts.transcript nunca aparece).
 * Por isso agora capturamos a transcrição ao vivo via
 * recording_config.realtime_endpoints (webhook separado, ver
 * app/api/recall/realtime-transcript/route.ts), guardando cada trecho em
 * aulas.transcript_parcial conforme chega, em vez de pedir um transcript
 * pronto no final.
 *
 * VOCABULÁRIO CUSTOMIZADO (tentativa best-effort): em aulas reais, palavras
 * em inglês ditas no meio de uma frase em português (o professor traduzindo
 * um termo novo) às vezes saem completamente corrompidas na transcrição -
 * ex: "office" virou "selim, eto" e "hallway" virou "Islou" numa aula real.
 * A Gladia documenta um campo "custom_vocabulary"/"custom_vocabulary_config"
 * pra dar um empurrão no reconhecimento de palavras específicas, mas não
 * achamos confirmação de que a Recall.ai repassa esse campo pro provedor
 * "gladia_v2_streaming" especificamente (docs.recall.ai está bloqueado
 * neste ambiente - só conseguimos confirmar o shape desse campo pela API
 * da própria Gladia e por um SDK Go não-oficial da Recall, nenhum dos dois
 * é garantia de que funciona aqui). Por isso a criação do bot tenta COM
 * esse campo primeiro e, se a Recall.ai recusar com 400, tenta de novo SEM
 * ele - assim um palpite errado de schema nunca impede o bot de ser criado,
 * só perde o possível ganho de precisão. Teste com uma aula real pra ver se
 * fez diferença (e se não fez 400 nenhuma vez, o campo foi aceito).
 */
const VOCABULARIO_INGLES_COMUM = [
  "office", "bedroom", "bathroom", "kitchen", "living room", "hallway", "garage", "backyard",
  "table", "chair", "desk", "pen", "pencil", "keyboard", "notebook", "eraser", "window", "door",
  "floor", "ceiling", "wall", "bookshelf", "computer", "phone", "mouse", "screen",
  "fridge", "stove", "sink", "shower", "closet", "mirror", "lamp", "couch", "pillow", "blanket",
  "fork", "knife", "spoon", "plate", "cup", "glass",
];

export async function createBot(meetingUrl: string, webhookUrl: string, joinAt?: string) {
  // O endpoint de transcrição em tempo real é separado do webhook_url de
  // status do bot (coisas diferentes na API da Recall.ai) - deriva da
  // mesma origem só pra não precisar mudar a assinatura dessa função nem
  // quem chama ela. O "segredo" na query string é só uma trava simples
  // (não é verificação de assinatura) pra barrar POST aleatório de fora,
  // já que não achamos confirmação de que esses eventos vêm assinados
  // como os de status (que usam Svix).
  const origem = new URL(webhookUrl).origin;
  const realtimeUrl = `${origem}/api/recall/realtime-transcript?segredo=${encodeURIComponent(process.env.RECALL_WEBHOOK_SECRET ?? "")}`;

  function montarCorpo(comVocabularioCustomizado: boolean) {
    return {
      meeting_url: meetingUrl,
      bot_name: "AI Lumina",
      webhook_url: webhookUrl,
      ...(joinAt ? { join_at: joinAt } : {}),
      // video_mixed_mp4: null é o jeito documentado (API 1.11, caso de uso
      // "Transcribing without recording") de o bot NÃO gravar vídeo da
      // reunião - sem isso o Recall.ai grava por padrão mesmo só pedindo
      // transcript. A gente só quer o texto, nunca o vídeo.
      recording_config: {
        video_mixed_mp4: null,
        transcript: {
          provider: {
            gladia_v2_streaming: {
              language_config: {
                code_switching: true,
                ...(comVocabularioCustomizado
                  ? {
                      custom_vocabulary: true,
                      custom_vocabulary_config: {
                        default_intensity: 0.4,
                        vocabulary: VOCABULARIO_INGLES_COMUM.map((termo) => ({ value: termo })),
                      },
                    }
                  : {}),
              },
            },
          },
        },
        realtime_endpoints: [
          {
            type: "webhook",
            url: realtimeUrl,
            events: ["transcript.data"],
          },
        ],
      },
    };
  }

  let res = await fetch(`${RECALL_API_BASE}/bot/`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(montarCorpo(true)),
  });

  if (!res.ok) {
    const erroTexto = await res.text();
    console.warn(
      `Recall.ai recusou criar o bot com vocabulário customizado (${res.status}): ${erroTexto} - tentando de novo sem esse campo (provavelmente não é suportado pra esse provedor/conta).`,
    );
    res = await fetch(`${RECALL_API_BASE}/bot/`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(montarCorpo(false)),
    });
  }

  if (!res.ok) {
    throw new Error(
      `Falha ao criar bot no Recall.ai (${res.status}): ${await res.text()}`,
    );
  }

  const data = (await res.json()) as { id: string };
  return data.id;
}

/**
 * Extrai um trecho de transcrição ao vivo do payload do evento
 * "transcript.data" (recording_config.realtime_endpoints) - diferente do
 * transcript pronto de "transcript.done", esse vem em pedaços conforme a
 * fala acontece. Formato: data.data.words[].text (texto) e
 * data.data.participant.name (quem falou, pode vir null). Devolve null se
 * o payload não tiver nenhuma palavra (ex: evento de outro tipo).
 */
export function extractTranscriptoRealtime(
  payload: unknown,
): { botId: string; texto: string; falante: string | null } | null {
  const botId = extractBotId(payload);
  if (!botId || !payload || typeof payload !== "object") return null;

  const obj = payload as Record<string, unknown>;
  const data = obj.data as Record<string, unknown> | undefined;
  const innerData = data?.data as Record<string, unknown> | undefined;
  const words = innerData?.words as Record<string, unknown>[] | undefined;
  if (!Array.isArray(words) || words.length === 0) return null;

  const texto = words
    .map((w) => (typeof w.text === "string" ? w.text : ""))
    .filter(Boolean)
    .join(" ")
    .trim();
  if (!texto) return null;

  const participant = innerData?.participant as Record<string, unknown> | undefined;
  const falante = typeof participant?.name === "string" ? participant.name : null;

  return { botId, texto, falante };
}

/**
 * Apaga a mídia (áudio) da gravação depois que já extraímos o transcript e
 * a análise de IA - rede de segurança de custo/armazenamento pro caso de
 * algum provedor de transcrição ainda persistir mídia bruta, mesmo com
 * video_mixed_mp4: null em createBot(). Não apaga o transcript em si
 * (recurso separado da mídia), então não afeta reprocessar().
 */
export async function deleteBotMedia(botId: string): Promise<void> {
  const res = await fetch(`${RECALL_API_BASE}/bot/${botId}/delete_media/`, {
    method: "POST",
    headers: authHeaders(),
  });

  if (!res.ok) {
    throw new Error(`Falha ao apagar mídia do bot no Recall.ai (${res.status}): ${await res.text()}`);
  }
}

/** Extrai um bot id de formatos plausíveis de payload de webhook. */
export function extractBotId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const direct = obj.bot_id ?? obj.id;
  if (typeof direct === "string") return direct;
  const nested = obj.data as Record<string, unknown> | undefined;
  const nestedBot = nested?.bot as Record<string, unknown> | undefined;
  if (typeof nestedBot?.id === "string") return nestedBot.id;
  return null;
}

/**
 * O evento "transcript.done" traz data.transcript.id - um recurso próprio,
 * não aninhado no bot. Só esse evento carrega esse id (outros eventos do
 * bot, como bot.done, não têm transcript nenhum ainda).
 */
export function extractTranscriptId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const data = obj.data as Record<string, unknown> | undefined;
  const transcript = data?.transcript as Record<string, unknown> | undefined;
  return typeof transcript?.id === "string" ? transcript.id : null;
}

export type StatusBot = {
  transcriptId: string | null;
  /** Id da gravação mais recente do bot, mesmo sem transcript pronto ainda -
   * usado pra disparar create_transcript nela (ver criarTranscriptAssincrono)
   * quando o bot gravou mas não tem transcript nenhum (ex: foi criado com um
   * provedor de tempo real por engano, que não deixa transcript recuperável
   * depois - ver comentário em createBot). */
  recordingId: string | null;
  /** Último código de status do bot (ex: "joining_call", "in_call_recording",
   * "call_ended", "done", "fatal") - histórico completo em status_changes,
   * conferido na doc da Recall.ai (docs.recall.ai/docs/bot-status-change-events).
   * A Recall avisa pra não tratar isso como enum fechado (podem adicionar
   * códigos novos), então aqui é só pra dar um erro mais específico pro
   * usuário, nunca pra decisão de lógica. */
  statusCode: string | null;
  statusMessage: string | null;
};

/**
 * Busca o transcript_id a partir só do bot_id, pra reprocessar uma aula sem
 * depender de ter recebido o payload do webhook (a gente só guarda o
 * recall_bot_id no banco, não o transcript_id). O formato é
 * bot.recordings[].media_shortcuts.transcript.data.id (confirmado na doc da
 * Recall.ai), mas essa função tenta achar o id em qualquer lugar plausível
 * da resposta. Também devolve o último status do bot (status_changes),
 * pra dar um erro mais útil que "não achei" quando o transcript ainda não
 * existe - ex: bot ainda gravando, ou deu erro fatal.
 */
export async function getTranscriptIdFromBot(botId: string): Promise<StatusBot> {
  const res = await fetch(`${RECALL_API_BASE}/bot/${botId}/`, { headers: authHeaders() });
  if (!res.ok) {
    throw new Error(`Falha ao buscar bot no Recall.ai (${res.status}): ${await res.text()}`);
  }

  const bot = (await res.json()) as Record<string, unknown>;

  let transcriptId: string | null = null;
  let recordingId: string | null = null;
  const recordings = (bot.recordings as Record<string, unknown>[] | undefined) ?? [];
  for (const recording of recordings) {
    if (typeof recording.id === "string") recordingId = recording.id;
    const shortcuts = recording.media_shortcuts as Record<string, unknown> | undefined;
    const transcript = shortcuts?.transcript as Record<string, unknown> | undefined;
    const data = transcript?.data as Record<string, unknown> | undefined;
    if (typeof data?.id === "string") {
      transcriptId = data.id;
      break;
    }
  }

  const statusChanges = (bot.status_changes as Record<string, unknown>[] | undefined) ?? [];
  const ultimoStatus = statusChanges[statusChanges.length - 1];
  const statusCode = typeof ultimoStatus?.code === "string" ? ultimoStatus.code : null;
  const statusMessage = typeof ultimoStatus?.message === "string" ? ultimoStatus.message : null;

  return { transcriptId, recordingId, statusCode, statusMessage };
}

/**
 * Dispara a geração de transcript assíncrono pra uma gravação que já existe
 * (ex: bot criado antes do fix do provedor de streaming->async em
 * createBot() - o áudio/gravação já existe na Recall.ai, só nunca foi pedido
 * um transcript assíncrono dela). É assíncrono igual na criação do bot: não
 * devolve o transcript na hora, só confirma que o processamento começou -
 * reprocessar() precisa ser chamado de novo depois de alguns minutos pra
 * pegar o resultado.
 */
export async function criarTranscriptAssincrono(recordingId: string): Promise<void> {
  const res = await fetch(`${RECALL_API_BASE}/recording/${recordingId}/create_transcript/`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      provider: {
        assembly_ai_async_chunked: {
          language_detection: true,
        },
      },
    }),
  });

  if (!res.ok) {
    throw new Error(
      `Falha ao criar transcript assíncrono no Recall.ai (${res.status}): ${await res.text()}`,
    );
  }
}

export async function getTranscriptText(transcriptId: string): Promise<string> {
  // GET /bot/{id}/transcript/ é o endpoint antigo e não existe mais nesse
  // formato para bots criados com recording_config - a transcrição agora é
  // um recurso próprio (transcript.id vindo do webhook), buscado aqui e
  // baixado via download_url (guardado em blob storage, não inline).
  const res = await fetch(`${RECALL_API_BASE}/transcript/${transcriptId}/`, {
    headers: authHeaders(),
  });

  if (!res.ok) {
    throw new Error(
      `Falha ao buscar transcript no Recall.ai (${res.status}): ${await res.text()}`,
    );
  }

  const meta = (await res.json()) as Record<string, unknown>;
  const downloadUrl = findDownloadUrl(meta);
  if (!downloadUrl) {
    console.error("Transcript sem download_url reconhecível", JSON.stringify(meta).slice(0, 2000));
    throw new Error("Resposta do transcript sem download_url");
  }

  const fileRes = await fetch(downloadUrl);
  if (!fileRes.ok) {
    throw new Error(`Falha ao baixar transcript (${fileRes.status})`);
  }

  const data = (await fileRes.json()) as unknown;
  return flattenTranscript(data);
}

/** Tenta achar a download_url em alguns formatos plausíveis de resposta. */
function findDownloadUrl(meta: Record<string, unknown>): string | null {
  const paths: unknown[] = [
    (meta.data as Record<string, unknown> | undefined)?.download_url,
    meta.download_url,
    ((meta.data as Record<string, unknown> | undefined)?.data as Record<string, unknown> | undefined)
      ?.download_url,
  ];
  const found = paths.find((v) => typeof v === "string");
  return typeof found === "string" ? found : null;
}

/** Tenta lidar com alguns formatos plausíveis de resposta de transcript. */
function flattenTranscript(data: unknown): string {
  if (typeof data === "string") return data;
  if (!Array.isArray(data)) return "";

  return data
    .map((segment) => {
      if (typeof segment === "string") return segment;
      if (segment && typeof segment === "object") {
        const s = segment as Record<string, unknown>;
        if (typeof s.text === "string") return s.text;
        if (Array.isArray(s.words)) {
          return s.words
            .map((w) =>
              typeof w === "object" && w && "text" in w
                ? String((w as { text: unknown }).text)
                : "",
            )
            .join(" ");
        }
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}
