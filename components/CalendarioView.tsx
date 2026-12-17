"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Aluno, Aula, ErroAula, TarefaAula, Vocabulario } from "@/lib/types";
import AulaModal from "@/components/AulaModal";
import { inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/ui";

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

function hojeStr() {
  return new Date().toISOString().slice(0, 10);
}

/** Soma dias a uma data "YYYY-MM-DD" sem risco de fuso horário (usa UTC
 * o tempo todo, já que a data em si não tem componente de hora). */
function somarDias(iso: string, dias: number): string {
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
function gerarOcorrencias(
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

function primeiroDiaDoMes(ano: number, mes: number) {
  return new Date(ano, mes, 1);
}

/** Grade de 6 semanas (42 dias) começando no domingo antes/igual ao dia 1. */
function gerarGrade(ano: number, mes: number): Date[] {
  const inicio = primeiroDiaDoMes(ano, mes);
  const offset = inicio.getDay();
  const primeiroDaGrade = new Date(ano, mes, 1 - offset);
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(primeiroDaGrade);
    d.setDate(primeiroDaGrade.getDate() + i);
    return d;
  });
}

function paraISO(d: Date) {
  return d.toISOString().slice(0, 10);
}

export default function CalendarioView({
  initialAulas,
  alunos: initialAlunos,
  initialTarefasAula,
  initialVocabulario,
  initialErros,
}: {
  initialAulas: Aula[];
  alunos: Aluno[];
  initialTarefasAula: TarefaAula[];
  initialVocabulario: Vocabulario[];
  initialErros: ErroAula[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const hoje = new Date();

  const [ano, setAno] = useState(hoje.getFullYear());
  const [mes, setMes] = useState(hoje.getMonth());
  const [alunos, setAlunos] = useState<Aluno[]>(initialAlunos);
  const [aulas, setAulas] = useState<Aula[]>(initialAulas);
  const [tarefasAula, setTarefasAula] = useState<TarefaAula[]>(initialTarefasAula);
  const [vocabulario, setVocabulario] = useState<Vocabulario[]>(initialVocabulario);
  const [erros, setErros] = useState<ErroAula[]>(initialErros);
  const [openAulaId, setOpenAulaId] = useState<string | null>(null);
  const [novaAulaData, setNovaAulaData] = useState(hojeStr());

  const alunoPorId = new Map(alunos.map((a) => [a.id, a]));
  const aulasPorDia = useMemo(() => {
    const map = new Map<string, Aula[]>();
    for (const a of aulas) {
      if (!a.data) continue;
      const lista = map.get(a.data) ?? [];
      lista.push(a);
      map.set(a.data, lista);
    }
    for (const lista of map.values()) {
      lista.sort((a, b) => (a.horario ?? "").localeCompare(b.horario ?? ""));
    }
    return map;
  }, [aulas]);

  async function criarAluno(nome: string): Promise<Aluno | null> {
    const { data, error } = await supabase.rpc("criar_aluno", { p_nome: nome });
    if (error || !data) {
      console.error("Falha ao criar aluno", error);
      return null;
    }
    const novoAluno = data as Aluno;
    setAlunos((prev) => [...prev, novoAluno]);
    return novoAluno;
  }

  async function addAula(fields: {
    alunoId: string;
    titulo: string;
    data: string;
    horario: string;
    meetLink: string;
    diasSemana: number[];
    intervaloSemanas: number;
    limiteQuantidade: number | null;
  }): Promise<string | null> {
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
      return error?.message ?? "Falha ao criar aula";
    }
    const novasAulas = rows as Aula[];
    setAulas((prev) => [...prev, ...novasAulas]);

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
        setAulas((prev) =>
          prev.map((a) => (atualizacoes.has(a.id) ? { ...a, recall_bot_id: atualizacoes.get(a.id)! } : a)),
        );
      }
    }

    return null;
  }

  async function updateAula(id: string, fields: Partial<Aula>) {
    const prev = aulas;
    setAulas((cur) => cur.map((a) => (a.id === id ? { ...a, ...fields } : a)));
    const { error } = await supabase.from("aulas").update(fields).eq("id", id);
    if (error) {
      console.error("Falha ao atualizar aula", error);
      setAulas(prev);
      return;
    }
    // Se a aula agora tem link+data+horário, agenda o bot pra entrar
    // sozinho 1 min antes - sem precisar clicar em "iniciar gravação".
    if (fields.meet_link || fields.data || fields.horario || fields.status) {
      const res = await fetch("/api/recall/agendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aulaId: id }),
      });
      const body = (await res.json()) as { botId?: string };
      if (body.botId) {
        setAulas((cur) => cur.map((a) => (a.id === id ? { ...a, recall_bot_id: body.botId! } : a)));
      }
    }
  }

  async function removeAula(id: string) {
    const prev = aulas;
    setAulas((cur) => cur.filter((a) => a.id !== id));
    const { error } = await supabase.from("aulas").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover aula", error);
      setAulas(prev);
    }
  }

  async function iniciarGravacao(aulaId: string) {
    const res = await fetch("/api/recall/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aulaId }),
    });
    const body = (await res.json()) as { botId?: string; error?: string };
    if (!res.ok || !body.botId) {
      console.error("Falha ao iniciar gravação", body.error);
      return body.error ?? "Falha ao iniciar gravação";
    }
    setAulas((prev) => prev.map((a) => (a.id === aulaId ? { ...a, recall_bot_id: body.botId! } : a)));
    return null;
  }

  async function toggleTarefaAula(tarefa: TarefaAula) {
    const prev = tarefasAula;
    const concluida = !tarefa.concluida;
    setTarefasAula((cur) => cur.map((t) => (t.id === tarefa.id ? { ...t, concluida } : t)));
    const { error } = await supabase.from("tarefas_aula").update({ concluida }).eq("id", tarefa.id);
    if (error) {
      console.error("Falha ao atualizar tarefa", error);
      setTarefasAula(prev);
    }
  }

  async function removeTarefaAula(id: string) {
    const prev = tarefasAula;
    setTarefasAula((cur) => cur.filter((t) => t.id !== id));
    const { error } = await supabase.from("tarefas_aula").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover tarefa", error);
      setTarefasAula(prev);
    }
  }

  async function addTarefaAula(aulaId: string, descricao: string) {
    const { data, error } = await supabase
      .from("tarefas_aula")
      .insert({ aula_id: aulaId, descricao, tipo: "checklist" })
      .select()
      .single();
    if (error || !data) {
      console.error("Falha ao adicionar tarefa", error);
      return;
    }
    setTarefasAula((prev) => [...prev, data as TarefaAula]);
  }

  async function refreshAula(aulaId: string) {
    const [{ data: a }, { data: tarefas }, { data: vocab }, { data: errosData }] = await Promise.all([
      supabase.from("aulas").select("*").eq("id", aulaId).single(),
      supabase.from("tarefas_aula").select("*").eq("aula_id", aulaId),
      supabase.from("vocabulario").select("*").eq("aula_id", aulaId),
      supabase.from("erros_aula").select("*").eq("aula_id", aulaId),
    ]);
    if (a) setAulas((prev) => prev.map((x) => (x.id === aulaId ? (a as Aula) : x)));
    if (tarefas) {
      setTarefasAula((prev) => [...prev.filter((t) => t.aula_id !== aulaId), ...(tarefas as TarefaAula[])]);
    }
    if (vocab) {
      setVocabulario((prev) => [...prev.filter((v) => v.aula_id !== aulaId), ...(vocab as Vocabulario[])]);
    }
    if (errosData) {
      setErros((prev) => [...prev.filter((e) => e.aula_id !== aulaId), ...(errosData as ErroAula[])]);
    }
  }

  async function reprocessarAula(aulaId: string) {
    const res = await fetch("/api/recall/reprocessar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aulaId }),
    });
    const body = (await res.json()) as { error?: string };
    if (!res.ok) {
      console.error("Falha ao reprocessar aula", body.error);
      return body.error ?? "Falha ao reprocessar";
    }
    await refreshAula(aulaId);
    return null;
  }

  const grade = gerarGrade(ano, mes);
  const openAula = aulas.find((a) => a.id === openAulaId) ?? null;
  const hojeISO = hojeStr();
  const proximasAulas = useMemo(
    () =>
      aulas
        .filter((a) => a.status === "planejada" && a.data && a.data >= hojeISO)
        .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? "") || (a.horario ?? "").localeCompare(b.horario ?? ""))
        .slice(0, 5),
    [aulas, hojeISO],
  );

  function mesAnterior() {
    if (mes === 0) {
      setMes(11);
      setAno((a) => a - 1);
    } else {
      setMes((m) => m - 1);
    }
  }

  function mesSeguinte() {
    if (mes === 11) {
      setMes(0);
      setAno((a) => a + 1);
    } else {
      setMes((m) => m + 1);
    }
  }

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight text-ink">Agendar aula</h1>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <FormNovaAula
            data={novaAulaData}
            onChangeData={setNovaAulaData}
            alunos={alunos}
            onAdd={addAula}
            onCriarAluno={criarAluno}
          />

          <section className="mt-6">
            <h2 className="mb-2 text-sm font-semibold text-ink">Próximas aulas</h2>
            <div className="flex flex-col gap-2">
              {proximasAulas.length === 0 && (
                <div className="text-sm text-muted">Nenhuma aula agendada.</div>
              )}
              {proximasAulas.map((a) => {
                const aluno = a.aluno_id ? alunoPorId.get(a.aluno_id) : null;
                return (
                  <button
                    key={a.id}
                    onClick={() => setOpenAulaId(a.id)}
                    className="flex items-center justify-between rounded-lg border border-border bg-surface p-3 text-left transition hover:border-brand"
                  >
                    <div>
                      <div className="text-sm text-ink">{aluno?.nome ?? "Sem aluno"}</div>
                      <div className="text-xs text-muted">
                        {a.titulo}
                        {a.data ? ` · ${a.data}` : ""}
                        {a.horario ? ` · ${a.horario}` : ""}
                      </div>
                    </div>
                    {aluno?.nivel_cefr && (
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase text-muted">
                        {aluno.nivel_cefr}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Calendário como auxílio, não como fluxo principal: só pra
            professora bater o olho no que já tem marcado antes de escolher
            a data da aula nova, e evitar marcar aulas em cima umas das
            outras. Clicar num dia preenche a data no formulário ao lado -
            não precisa trocar de tela/aba pra isso. */}
        <aside className="rounded-xl border border-border bg-surface p-3 lg:col-span-1">
          <div className="mb-2 flex items-center justify-between">
            <button
              onClick={mesAnterior}
              title="Mês anterior"
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-ink"
            >
              ←
            </button>
            <span className="text-xs font-medium text-ink">
              {MESES[mes]} {ano}
            </span>
            <button
              onClick={mesSeguinte}
              title="Próximo mês"
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-ink"
            >
              →
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {DIAS_SEMANA.map((d) => (
              <div key={d} className="text-center text-[10px] font-medium uppercase text-faint">
                {d[0]}
              </div>
            ))}
            {grade.map((dia) => {
              const iso = paraISO(dia);
              const doMes = dia.getMonth() === mes;
              const aulasDoDia = aulasPorDia.get(iso) ?? [];
              const isHoje = iso === hojeISO;
              const isSelecionado = iso === novaAulaData;

              return (
                <button
                  key={iso}
                  onClick={() => setNovaAulaData(iso)}
                  title={
                    aulasDoDia.length > 0
                      ? aulasDoDia
                          .map((a) => `${a.horario ? `${a.horario} ` : ""}${alunoPorId.get(a.aluno_id ?? "")?.nome ?? "Sem aluno"}`)
                          .join("\n")
                      : undefined
                  }
                  className={`flex h-9 flex-col items-center justify-center rounded-md text-[11px] transition ${
                    doMes ? "" : "opacity-35"
                  } ${
                    isSelecionado
                      ? "bg-brand text-brand-ink"
                      : isHoje
                        ? "border border-brand text-ink"
                        : "text-ink hover:bg-surface-2"
                  }`}
                >
                  <span className={isSelecionado ? "font-semibold" : ""}>{dia.getDate()}</span>
                  {aulasDoDia.length > 0 && (
                    <span
                      className={`mt-0.5 h-1 w-1 rounded-full ${
                        isSelecionado ? "bg-brand-ink" : "bg-brand"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-[11px] text-muted">Clique num dia pra usar essa data na aula nova.</p>
        </aside>
      </div>

      {openAula && (
        <AulaModal
          aula={openAula}
          alunos={alunos}
          tarefas={tarefasAula.filter((t) => t.aula_id === openAula.id)}
          vocabulario={vocabulario.filter((v) => v.aula_id === openAula.id)}
          erros={erros.filter((e) => e.aula_id === openAula.id)}
          onClose={() => setOpenAulaId(null)}
          onSave={(fields) => updateAula(openAula.id, fields)}
          onIniciarGravacao={() => iniciarGravacao(openAula.id)}
          onRefresh={() => refreshAula(openAula.id)}
          onReprocessar={() => reprocessarAula(openAula.id)}
          onToggleTarefa={toggleTarefaAula}
          onAddTarefa={(descricao) => addTarefaAula(openAula.id, descricao)}
          onRemoveTarefa={removeTarefaAula}
          onRemoveAula={() => {
            removeAula(openAula.id);
            setOpenAulaId(null);
          }}
        />
      )}
    </div>
  );
}

function FormNovaAula({
  data,
  onChangeData,
  alunos,
  onAdd,
  onCriarAluno,
}: {
  data: string;
  onChangeData: (data: string) => void;
  alunos: Aluno[];
  onAdd: (fields: {
    alunoId: string;
    titulo: string;
    data: string;
    horario: string;
    meetLink: string;
    diasSemana: number[];
    intervaloSemanas: number;
    limiteQuantidade: number | null;
  }) => Promise<string | null>;
  onCriarAluno: (nome: string) => Promise<Aluno | null>;
}) {
  const [alunoId, setAlunoId] = useState("");
  const [criandoAluno, setCriandoAluno] = useState(false);
  const [nomeNovoAluno, setNomeNovoAluno] = useState("");
  const [salvandoAluno, setSalvandoAluno] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [horario, setHorario] = useState("");
  const [meetLink, setMeetLink] = useState("");
  const [recorrente, setRecorrente] = useState(false);
  const [intervaloSemanas, setIntervaloSemanas] = useState("1");
  const [diasSemana, setDiasSemana] = useState<number[]>([new Date(`${data}T00:00:00Z`).getUTCDay()]);
  const [limitarQuantidade, setLimitarQuantidade] = useState(false);
  const [quantidadeLimite, setQuantidadeLimite] = useState("12");
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);

  // Trocar a data (campo, atalho Hoje/Amanhã ou clicando num dia no
  // calendário) atualiza o dia da semana pré-selecionado da recorrência,
  // já que ele só faz sentido em relação à data escolhida.
  function mudarData(novaData: string) {
    onChangeData(novaData);
    setDiasSemana([new Date(`${novaData}T00:00:00Z`).getUTCDay()]);
  }

  function alternarDia(dia: number) {
    setDiasSemana((prev) => (prev.includes(dia) ? prev.filter((d) => d !== dia) : [...prev, dia]));
  }

  async function handleCriarAluno() {
    if (!nomeNovoAluno.trim()) return;
    setSalvandoAluno(true);
    const novoAluno = await onCriarAluno(nomeNovoAluno.trim());
    setSalvandoAluno(false);
    if (!novoAluno) return;
    setAlunoId(novoAluno.id);
    setNomeNovoAluno("");
    setCriandoAluno(false);
  }

  async function handleAdd() {
    if (!alunoId || !titulo.trim()) return;
    setSaving(true);
    setErro(null);
    setSucesso(false);
    const resultado = await onAdd({
      alunoId,
      titulo: titulo.trim(),
      data,
      horario,
      meetLink,
      diasSemana: recorrente ? diasSemana : [],
      intervaloSemanas: Math.max(1, Number(intervaloSemanas) || 1),
      limiteQuantidade: recorrente && limitarQuantidade ? Math.max(1, Number(quantidadeLimite) || 1) : null,
    });
    setSaving(false);
    if (resultado) {
      setErro(resultado);
      return;
    }
    // Mantém aluno e data (comum marcar mais de uma aula seguida pro
    // mesmo aluno/dia) e limpa só o que é específico dessa aula.
    setTitulo("");
    setHorario("");
    setMeetLink("");
    setRecorrente(false);
    setLimitarQuantidade(false);
    setSucesso(true);
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3">
        <label className={labelClass}>Quando</label>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => mudarData(hojeStr())}
            className={data === hojeStr() ? primaryButtonClass : secondaryButtonClass}
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => mudarData(somarDias(hojeStr(), 1))}
            className={data === somarDias(hojeStr(), 1) ? primaryButtonClass : secondaryButtonClass}
          >
            Amanhã
          </button>
          <input
            type="date"
            value={data}
            onChange={(e) => mudarData(e.target.value)}
            className={inputClass}
            style={{ width: "auto" }}
          />
        </div>
      </div>

      {criandoAluno ? (
        <div className="mb-2 flex gap-2">
          <input
            autoFocus
            value={nomeNovoAluno}
            onChange={(e) => setNomeNovoAluno(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCriarAluno()}
            placeholder="Nome do novo aluno..."
            className={`flex-1 ${inputClass}`}
          />
          <button
            type="button"
            onClick={handleCriarAluno}
            disabled={salvandoAluno || !nomeNovoAluno.trim()}
            className={primaryButtonClass}
          >
            {salvandoAluno ? "Criando..." : "Criar"}
          </button>
          <button
            type="button"
            onClick={() => {
              setCriandoAluno(false);
              setNomeNovoAluno("");
            }}
            className={secondaryButtonClass}
          >
            Cancelar
          </button>
        </div>
      ) : (
        <div className="mb-2 flex gap-2">
          <select
            value={alunoId}
            onChange={(e) => setAlunoId(e.target.value)}
            className={`flex-1 ${inputClass}`}
          >
            <option value="">Selecione o aluno</option>
            {alunos.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nome}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setCriandoAluno(true)} className={secondaryButtonClass}>
            + Novo aluno
          </button>
        </div>
      )}
      <input
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        placeholder="Título da aula..."
        className={`mb-2 ${inputClass}`}
      />
      <div className="mb-2 flex gap-2">
        <input
          type="time"
          value={horario}
          onChange={(e) => setHorario(e.target.value)}
          className={inputClass}
          style={{ width: "auto" }}
        />
        <input
          value={meetLink}
          onChange={(e) => setMeetLink(e.target.value)}
          placeholder="Link da chamada (opcional)"
          className={`flex-1 ${inputClass}`}
        />
      </div>

      <label className="mb-3 flex items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={recorrente}
          onChange={(e) => setRecorrente(e.target.checked)}
          className="h-4 w-4"
        />
        Repetir
      </label>
      {recorrente && (
        <div className="mb-3 rounded-lg border border-border bg-surface-2 p-3">
          <div className="mb-3 flex items-center gap-2 text-sm text-ink">
            <span>Repetir a cada</span>
            <input
              type="number"
              min={1}
              max={8}
              value={intervaloSemanas}
              onChange={(e) => setIntervaloSemanas(e.target.value)}
              className={inputClass}
              style={{ width: "64px" }}
            />
            <span>semana(s)</span>
          </div>

          <div className="mb-3">
            <label className={labelClass}>Nos dias</label>
            <div className="flex flex-wrap gap-1.5">
              {DIAS_SEMANA.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => alternarDia(i)}
                  className={`h-8 w-10 rounded-lg border text-xs font-medium uppercase transition ${
                    diasSemana.includes(i)
                      ? "border-brand bg-brand text-brand-ink"
                      : "border-border bg-surface text-muted hover:border-brand hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="mb-1 flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={limitarQuantidade}
              onChange={(e) => setLimitarQuantidade(e.target.checked)}
              className="h-4 w-4"
            />
            Limitar quantidade de aulas
          </label>
          {limitarQuantidade ? (
            <input
              type="number"
              min={1}
              max={120}
              value={quantidadeLimite}
              onChange={(e) => setQuantidadeLimite(e.target.value)}
              className={inputClass}
              style={{ width: "64px" }}
            />
          ) : (
            <p className="text-xs text-muted">
              Sem limite, cria as aulas dos próximos 6 meses - repita o cadastro depois pra continuar.
            </p>
          )}
        </div>
      )}

      {erro && <p className="mb-3 text-xs text-danger">{erro}</p>}
      {sucesso && !erro && <p className="mb-3 text-xs text-success">✓ Aula criada.</p>}

      <div className="flex justify-end">
        <button onClick={handleAdd} disabled={saving || !alunoId} className={primaryButtonClass}>
          {saving ? "Salvando..." : "Criar aula"}
        </button>
      </div>
    </div>
  );
}
