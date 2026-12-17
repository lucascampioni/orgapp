"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Aluno, Aula, ErroAula, FeedbackProfessorAula, TarefaAula, Vocabulario } from "@/lib/types";
import AulaModal from "@/components/AulaModal";
import FormAula from "@/components/FormAula";
import { DIAS_SEMANA, hojeStr } from "@/lib/aulas";
import { criarAulasComRecorrencia, type CamposNovaAula } from "@/lib/criar-aulas";

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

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
  alunos,
  initialTarefasAula,
  initialVocabulario,
  initialErros,
  initialFeedbackProfessor,
}: {
  initialAulas: Aula[];
  alunos: Aluno[];
  initialTarefasAula: TarefaAula[];
  initialVocabulario: Vocabulario[];
  initialErros: ErroAula[];
  initialFeedbackProfessor: FeedbackProfessorAula[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const hoje = new Date();

  const [ano, setAno] = useState(hoje.getFullYear());
  const [mes, setMes] = useState(hoje.getMonth());
  const [aulas, setAulas] = useState<Aula[]>(initialAulas);
  const [tarefasAula, setTarefasAula] = useState<TarefaAula[]>(initialTarefasAula);
  const [vocabulario, setVocabulario] = useState<Vocabulario[]>(initialVocabulario);
  const [erros, setErros] = useState<ErroAula[]>(initialErros);
  const [feedbackProfessor, setFeedbackProfessor] = useState<FeedbackProfessorAula[]>(
    initialFeedbackProfessor,
  );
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

  async function addAula(fields: CamposNovaAula): Promise<string | null> {
    const resultado = await criarAulasComRecorrencia(supabase, fields);
    if ("erro" in resultado) return resultado.erro;
    setAulas((prev) => [...prev, ...resultado.aulas]);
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
    const [{ data: a }, { data: tarefas }, { data: vocab }, { data: errosData }, { data: feedbackData }] =
      await Promise.all([
        supabase.from("aulas").select("*").eq("id", aulaId).single(),
        supabase.from("tarefas_aula").select("*").eq("aula_id", aulaId),
        supabase.from("vocabulario").select("*").eq("aula_id", aulaId),
        supabase.from("erros_aula").select("*").eq("aula_id", aulaId),
        supabase.from("feedback_professor_aula").select("*").eq("aula_id", aulaId),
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
    if (feedbackData) {
      setFeedbackProfessor((prev) => [
        ...prev.filter((f) => f.aula_id !== aulaId),
        ...(feedbackData as FeedbackProfessorAula[]),
      ]);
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
          <FormAula
            data={novaAulaData}
            onChangeData={setNovaAulaData}
            alunos={alunos}
            onAdd={addAula}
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
          feedbackProfessor={feedbackProfessor.filter((f) => f.aula_id === openAula.id)}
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
