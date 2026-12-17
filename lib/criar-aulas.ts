import type { createClient } from "@/lib/supabase/client";
import type { Aula } from "@/lib/types";
import { gerarOcorrencias } from "@/lib/aulas";

export type CamposNovaAula = {
  alunoId: string;
  titulo: string;
  data: string;
  horario: string;
  meetLink: string;
  diasSemana: number[];
  intervaloSemanas: number;
  limiteQuantidade: number | null;
};

/**
 * Cria uma aula (ou várias, se for recorrente) e agenda o bot de IA
 * automaticamente em cada uma que já tiver link do Meet. Usado tanto na
 * tela de agendar aula quanto na aba "Aulas" do perfil do aluno, pra
 * garantir que os dois fluxos de criação se comportem exatamente igual.
 */
export async function criarAulasComRecorrencia(
  supabase: ReturnType<typeof createClient>,
  fields: CamposNovaAula,
): Promise<{ aulas: Aula[] } | { erro: string }> {
  const datas = gerarOcorrencias(fields.data, fields.diasSemana, fields.intervaloSemanas, fields.limiteQuantidade);
  const linhas = datas.map((data) => ({
    aluno_id: fields.alunoId,
    turma_id: null,
    titulo: fields.titulo,
    data,
    horario: fields.horario || null,
    meet_link: fields.meetLink.trim() || null,
    status: "planejada" as const,
  }));

  const { data: rows, error } = await supabase.from("aulas").insert(linhas).select();
  if (error || !rows) {
    console.error("Falha ao adicionar aula", error);
    return { erro: error?.message ?? "Falha ao criar aula" };
  }
  let novasAulas = rows as Aula[];

  // Já tem link+data+horário desde a criação - agenda o bot pra entrar
  // sozinho em cada ocorrência, sem precisar reabrir aula por aula.
  if (fields.meetLink.trim()) {
    const comBot = await Promise.all(
      novasAulas.map(async (aula) => {
        const res = await fetch("/api/recall/agendar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ aulaId: aula.id }),
        });
        const body = (await res.json()) as { botId?: string };
        return body.botId ? { id: aula.id, botId: body.botId } : null;
      }),
    );
    const atualizacoes = new Map(comBot.filter((c) => c !== null).map((c) => [c!.id, c!.botId]));
    if (atualizacoes.size > 0) {
      novasAulas = novasAulas.map((a) =>
        atualizacoes.has(a.id) ? { ...a, recall_bot_id: atualizacoes.get(a.id)! } : a,
      );
    }
  }

  return { aulas: novasAulas };
}
