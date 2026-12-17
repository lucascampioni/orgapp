export const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export function hojeStr() {
  return new Date().toISOString().slice(0, 10);
}

/** Soma dias a uma data "YYYY-MM-DD" sem risco de fuso horário (usa UTC
 * o tempo todo, já que a data em si não tem componente de hora). */
export function somarDias(iso: string, dias: number): string {
  const [ano, mes, dia] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

const HORIZONTE_DIAS_SEM_FIM = 180; // ~6 meses, quando não tem quantidade limite
const MAX_OCORRENCIAS = 120; // teto de segurança, independente do modo

/**
 * Gera as datas de uma recorrência semanal (não existe "série recorrente"
 * no banco - cada aula é uma linha independente, então isso materializa
 * todas as ocorrências de uma vez). Sem diasSemana, é só a própria
 * dataInicial (caso não-recorrente). Sem limiteQuantidade, gera dentro de
 * um horizonte fixo em vez de tentar ser "infinito" de verdade.
 */
export function gerarOcorrencias(
  dataInicial: string,
  diasSemana: number[],
  intervaloSemanas: number,
  limiteQuantidade: number | null,
): string[] {
  if (diasSemana.length === 0) return [dataInicial];

  const dataLimite = limiteQuantidade ? null : somarDias(dataInicial, HORIZONTE_DIAS_SEM_FIM);
  const maxOcorrencias = limiteQuantidade ? Math.min(limiteQuantidade, MAX_OCORRENCIAS) : MAX_OCORRENCIAS;
  const diaSemanaBase = new Date(`${dataInicial}T00:00:00Z`).getUTCDay();
  const domingoBase = somarDias(dataInicial, -diaSemanaBase);

  const datas: string[] = [];
  for (let semana = 0; datas.length < maxOcorrencias && semana < 300; semana++) {
    for (const d of [...diasSemana].sort((a, b) => a - b)) {
      const candidato = somarDias(domingoBase, semana * 7 * intervaloSemanas + d);
      if (candidato < dataInicial) continue;
      if (dataLimite && candidato > dataLimite) return datas;
      datas.push(candidato);
      if (datas.length >= maxOcorrencias) break;
    }
  }
  return datas;
}
