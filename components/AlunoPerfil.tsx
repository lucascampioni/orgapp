"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import type {
  Aluno,
  AlunoProfessor,
  Aula,
  Convite,
  ErroAula,
  FeedbackProfessorAula,
  Pagamento,
  TarefaAula,
  Vocabulario,
} from "@/lib/types";
import AulaModal from "@/components/AulaModal";
import FormAula from "@/components/FormAula";
import {
  TabButton,
  dangerLinkClass,
  hoje,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/ui";
import { NIVEIS_CEFR } from "@/lib/cefr";
import { OBJETIVOS } from "@/lib/objetivos";
import { criarAulasComRecorrencia, type CamposNovaAula } from "@/lib/criar-aulas";

type VincularContaResultado = {
  status: "convite_enviado" | "erro";
  mensagem: string | null;
};

type AlunoSubTab = "geral" | "aulas" | "vocabulario" | "pagamentos";

/** Gera N vencimentos mensais a partir de hoje, caindo sempre no
 * diaVencimento (ou no último dia do mês, se ele tiver menos dias que
 * isso - ex: dia 31 em fevereiro). Começa no mês atual se esse dia ainda
 * não passou, senão no mês seguinte. */
function proximosVencimentosMensais(diaVencimento: number, quantidade: number): string[] {
  const hojeData = new Date();
  const ano = hojeData.getFullYear();
  let mes = hojeData.getMonth();
  if (hojeData.getDate() > diaVencimento) {
    mes += 1;
  }

  const vencimentos: string[] = [];
  for (let i = 0; i < quantidade; i++) {
    const mesAlvo = mes + i;
    const ultimoDiaDoMes = new Date(ano, mesAlvo + 1, 0).getDate();
    const dia = Math.min(diaVencimento, ultimoDiaDoMes);
    const data = new Date(ano, mesAlvo, dia);
    vencimentos.push(data.toISOString().slice(0, 10));
  }
  return vencimentos;
}

export default function AlunoPerfil({
  aluno: alunoInicial,
  vinculo: vinculoInicial,
  convitePendente: convitePendenteInicial,
  initialAulas,
  initialTarefasAula,
  initialVocabulario,
  initialPagamentos,
  initialErros,
  initialFeedbackProfessor,
}: {
  aluno: Aluno;
  vinculo: AlunoProfessor | null;
  convitePendente: Convite | null;
  initialAulas: Aula[];
  initialTarefasAula: TarefaAula[];
  initialVocabulario: Vocabulario[];
  initialPagamentos: Pagamento[];
  initialErros: ErroAula[];
  initialFeedbackProfessor: FeedbackProfessorAula[];
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [convitePendente, setConvitePendente] = useState<Convite | null>(convitePendenteInicial);

  const [aluno, setAluno] = useState<Aluno>(alunoInicial);
  const [vinculo, setVinculo] = useState<AlunoProfessor | null>(vinculoInicial);
  const [aulas, setAulas] = useState<Aula[]>(initialAulas);
  const [tarefasAula, setTarefasAula] = useState<TarefaAula[]>(initialTarefasAula);
  const [vocabulario, setVocabulario] = useState<Vocabulario[]>(initialVocabulario);
  const [pagamentos, setPagamentos] = useState<Pagamento[]>(initialPagamentos);
  const [erros, setErros] = useState<ErroAula[]>(initialErros);
  const [feedbackProfessor, setFeedbackProfessor] = useState<FeedbackProfessorAula[]>(
    initialFeedbackProfessor,
  );
  const [sub, setSub] = useState<AlunoSubTab>("geral");
  const [openAulaId, setOpenAulaId] = useState<string | null>(null);
  const [novaAulaData, setNovaAulaData] = useState(hoje());

  function updateAluno(
    fields: Partial<
      Pick<
        Aluno,
        "observacoes" | "nome" | "email" | "nivel_cefr" | "objetivo" | "pontos_fortes" | "pontos_desenvolver"
      >
    >,
  ) {
    const prev = aluno;
    setAluno((cur) => ({ ...cur, ...fields }));
    supabase
      .from("alunos")
      .update(fields)
      .eq("id", aluno.id)
      .then(({ error }) => {
        if (error) {
          console.error("Falha ao atualizar aluno", error);
          setAluno(prev);
        }
      });
  }

  async function desvincularAluno() {
    const { error } = await supabase.from("aluno_professor").delete().eq("aluno_id", aluno.id);
    if (error) {
      console.error("Falha ao desvincular aluno", error);
      return;
    }
    router.push("/alunos");
    router.refresh();
  }

  async function vincularContaAluno(email: string): Promise<VincularContaResultado> {
    const { data, error } = await supabase.rpc("convidar_aluno", {
      p_email: email,
      p_aluno_id: aluno.id,
    });
    if (error || !data) {
      return { status: "erro", mensagem: error?.message ?? "Falha ao enviar convite" };
    }
    setAluno((cur) => ({ ...cur, email }));
    setConvitePendente(data as Convite);
    return { status: "convite_enviado", mensagem: null };
  }

  async function addAula(fields: CamposNovaAula): Promise<string | null> {
    const resultado = await criarAulasComRecorrencia(supabase, fields);
    if ("erro" in resultado) return resultado.erro;
    setAulas((prev) => [...prev, ...resultado.aulas]);
    return null;
  }

  async function updateAula(id: string, fields: Partial<Aula>) {
    const prevAulas = aulas;
    setAulas((prev) => prev.map((a) => (a.id === id ? { ...a, ...fields } : a)));
    const { error } = await supabase.from("aulas").update(fields).eq("id", id);
    if (error) {
      console.error("Falha ao atualizar aula", error);
      setAulas(prevAulas);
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
        setAulas((prev) => prev.map((a) => (a.id === id ? { ...a, recall_bot_id: body.botId! } : a)));
      }
    }
  }

  async function removeAula(id: string) {
    const prevAulas = aulas;
    setAulas((prev) => prev.filter((a) => a.id !== id));
    const { error } = await supabase.from("aulas").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover aula", error);
      setAulas(prevAulas);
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
      console.error("Falha ao atualizar tarefa da aula", error);
      setTarefasAula(prev);
    }
  }

  async function removeTarefaAula(id: string) {
    const prev = tarefasAula;
    setTarefasAula((cur) => cur.filter((t) => t.id !== id));
    const { error } = await supabase.from("tarefas_aula").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover tarefa da aula", error);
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
      console.error("Falha ao adicionar tarefa da aula", error);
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
      setTarefasAula((prev) => [
        ...prev.filter((t) => t.aula_id !== aulaId),
        ...(tarefas as TarefaAula[]),
      ]);
    }
    if (vocab) {
      setVocabulario((prev) => [
        ...prev.filter((v) => v.aula_id !== aulaId),
        ...(vocab as Vocabulario[]),
      ]);
    }
    if (errosData) {
      setErros((prev) => [
        ...prev.filter((e) => e.aula_id !== aulaId),
        ...(errosData as ErroAula[]),
      ]);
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

  async function addVocabulario(termo: string, significado: string, exemplo: string) {
    const { data, error } = await supabase
      .from("vocabulario")
      .insert({
        aluno_id: aluno.id,
        termo,
        significado: significado.trim() || null,
        exemplo: exemplo.trim() || null,
      })
      .select()
      .single();
    if (error || !data) {
      console.error("Falha ao adicionar vocabulário", error);
      return;
    }
    setVocabulario((prev) => [data as Vocabulario, ...prev]);
  }

  async function removeVocabulario(id: string) {
    const prev = vocabulario;
    setVocabulario((cur) => cur.filter((v) => v.id !== id));
    const { error } = await supabase.from("vocabulario").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover vocabulário", error);
      setVocabulario(prev);
    }
  }

  async function addPagamento(valor: number, vencimento: string, observacoes: string) {
    const { data, error } = await supabase
      .from("pagamentos")
      .insert({ aluno_id: aluno.id, valor, vencimento, observacoes: observacoes.trim() || null })
      .select()
      .single();
    if (error || !data) {
      console.error("Falha ao adicionar pagamento", error);
      return;
    }
    setPagamentos((prev) => [...prev, data as Pagamento]);
  }

  async function marcarPago(id: string) {
    const prev = pagamentos;
    const pagoEm = hoje();
    setPagamentos((cur) => cur.map((p) => (p.id === id ? { ...p, pago_em: pagoEm } : p)));
    const { error } = await supabase.from("pagamentos").update({ pago_em: pagoEm }).eq("id", id);
    if (error) {
      console.error("Falha ao marcar pagamento", error);
      setPagamentos(prev);
    }
  }

  async function removePagamento(id: string) {
    const prev = pagamentos;
    setPagamentos((cur) => cur.filter((p) => p.id !== id));
    const { error } = await supabase.from("pagamentos").delete().eq("id", id);
    if (error) {
      console.error("Falha ao remover pagamento", error);
      setPagamentos(prev);
    }
  }

  async function atualizarValorPorAula(valor: number | null) {
    if (!vinculo) return;
    const prev = vinculo;
    setVinculo((cur) => (cur ? { ...cur, valor_por_aula: valor } : cur));
    const { error } = await supabase
      .from("aluno_professor")
      .update({ valor_por_aula: valor })
      .eq("id", vinculo.id);
    if (error) {
      console.error("Falha ao salvar valor por aula", error);
      setVinculo(prev);
    }
  }

  async function gerarPagamentosRecorrentes(config: {
    diaVencimento: number;
    quantidade: number;
    modo: "fixo" | "por_aula";
    valorFixo: number;
    valorPorAula: number;
  }) {
    if (config.modo === "por_aula") {
      await atualizarValorPorAula(config.valorPorAula);
    }

    const vencimentos = proximosVencimentosMensais(config.diaVencimento, config.quantidade);
    const novos = vencimentos.map((vencimento) => {
      const valor =
        config.modo === "fixo"
          ? config.valorFixo
          : aulas.filter((a) => (a.data ?? "").slice(0, 7) === vencimento.slice(0, 7)).length *
            config.valorPorAula;
      return { aluno_id: aluno.id, valor, vencimento };
    });

    const { data, error } = await supabase.from("pagamentos").insert(novos).select();
    if (error || !data) {
      console.error("Falha ao gerar cobranças recorrentes", error);
      return;
    }
    setPagamentos((prev) => [...prev, ...(data as Pagamento[])]);
  }

  const hojeStr = hoje();
  const pendencias = tarefasAula.filter((t) => !t.concluida && aulas.some((a) => a.id === t.aula_id));
  const proximasAulas = aulas
    .filter((a) => a.status === "planejada" && a.data && a.data >= hojeStr)
    .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? ""));
  const historicoAulas = aulas
    .filter((a) => a.status === "dada" || !a.data || a.data < hojeStr)
    .sort((a, b) => (b.data ?? "").localeCompare(a.data ?? ""));
  const openAula = aulas.find((a) => a.id === openAulaId) ?? null;

  return (
    <div>
      <Link href="/alunos" className="mb-4 inline-block text-sm text-muted transition hover:text-ink">
        ← Voltar pros alunos
      </Link>

      <div className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            defaultValue={aluno.nome}
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== aluno.nome) updateAluno({ nome: value });
            }}
            className="font-display -ml-1 rounded-lg border border-transparent bg-transparent px-1 text-2xl font-semibold text-ink outline-none focus:border-border focus:bg-surface-2"
          />
          {aluno.nivel_cefr && (
            <span className="rounded-full border border-brand px-2 py-0.5 text-[11px] font-semibold uppercase text-brand">
              {aluno.nivel_cefr}
            </span>
          )}
          {aluno.objetivo && (
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted">
              {OBJETIVOS.find((o) => o.key === aluno.objetivo)?.label ?? aluno.objetivo}
            </span>
          )}
          {vinculo?.idioma && (
            <span className="rounded-full border border-teal px-2 py-0.5 text-[11px] text-teal">
              {vinculo.idioma}
            </span>
          )}
        </div>
        {aluno.contato && <div className="mt-0.5 text-[13px] text-muted">{aluno.contato}</div>}
      </div>

      <AlunoContaBanner
        aluno={aluno}
        convitePendente={convitePendente}
        onVincularConta={vincularContaAluno}
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <TabButton active={sub === "geral"} label="Visão geral" onClick={() => setSub("geral")} />
        <TabButton
          active={sub === "aulas"}
          label={`Aulas${pendencias.length > 0 ? ` (${pendencias.length})` : ""}`}
          onClick={() => setSub("aulas")}
        />
        <TabButton
          active={sub === "vocabulario"}
          label="Vocabulário novo"
          onClick={() => setSub("vocabulario")}
        />
        <TabButton
          active={sub === "pagamentos"}
          label="Pagamentos"
          onClick={() => setSub("pagamentos")}
        />
      </div>

      {sub === "geral" && (
        <AlunoGeral
          aluno={aluno}
          proximaAula={proximasAulas[0] ?? null}
          pendencias={pendencias.length}
          onUpdateAluno={updateAluno}
          onDesvincular={desvincularAluno}
        />
      )}

      {sub === "aulas" && (
        <AlunoAulas
          alunoId={aluno.id}
          novaAulaData={novaAulaData}
          onChangeNovaAulaData={setNovaAulaData}
          proximasAulas={proximasAulas}
          historicoAulas={historicoAulas}
          tarefasAula={tarefasAula}
          onAddAula={addAula}
          onOpenAula={setOpenAulaId}
        />
      )}

      {sub === "vocabulario" && (
        <AlunoVocabulario
          vocabulario={vocabulario}
          onAdd={addVocabulario}
          onRemove={removeVocabulario}
        />
      )}

      {sub === "pagamentos" && (
        <AlunoPagamentos
          pagamentos={pagamentos}
          valorPorAulaAtual={vinculo?.valor_por_aula ?? null}
          onAdd={addPagamento}
          onMarcarPago={marcarPago}
          onRemove={removePagamento}
          onGerarRecorrencia={gerarPagamentosRecorrentes}
        />
      )}

      {openAula && (
        <AulaModal
          aula={openAula}
          alunos={[aluno]}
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

function AlunoContaBanner({
  aluno,
  convitePendente,
  onVincularConta,
}: {
  aluno: Aluno;
  convitePendente: Convite | null;
  onVincularConta: (email: string) => Promise<VincularContaResultado>;
}) {
  const [emailAluno, setEmailAluno] = useState(aluno.email ?? "");
  const [vinculando, setVinculando] = useState(false);
  const [msgVinculo, setMsgVinculo] = useState<string | null>(null);

  async function handleVincularConta() {
    if (!emailAluno.trim()) return;
    setVinculando(true);
    setMsgVinculo(null);
    const resultado = await onVincularConta(emailAluno.trim());
    setVinculando(false);
    setMsgVinculo(
      resultado.status === "convite_enviado"
        ? "Convite enviado! Assim que o aluno aceitar (na conta dele, com esse e-mail), o vínculo passa a valer."
        : resultado.mensagem ?? "Não foi possível enviar o convite.",
    );
  }

  if (aluno.user_id) {
    return (
      <div className="mb-5 flex items-center gap-2 rounded-lg border border-success bg-success/5 px-3 py-2 text-sm text-ink">
        <span className="rounded-full border border-success px-1.5 py-0.5 text-[10px] font-medium text-success">
          conta vinculada
        </span>
        <span className="text-xs text-muted">Este aluno já tem cadastro no Lumina.</span>
      </div>
    );
  }

  if (convitePendente) {
    return (
      <div className="mb-5 rounded-xl border-2 border-violet bg-violet/5 p-4">
        <div className="mb-1 flex items-center gap-2">
          <span className="shrink-0 rounded-full border border-violet px-2 py-0.5 text-[10px] font-medium text-violet">
            aguardando aceite
          </span>
          <div className="text-sm font-semibold text-ink">
            Convite enviado pra {convitePendente.email}
          </div>
        </div>
        <p className="mb-3 text-xs text-muted">
          Assim que o aluno aceitar (na conta dele, com esse e-mail), a conta de login fica
          vinculada. Você já pode editar a aba dele normalmente enquanto isso.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            type="email"
            value={emailAluno}
            onChange={(e) => setEmailAluno(e.target.value)}
            placeholder="e-mail da conta do aluno"
            className={`min-w-[180px] flex-1 ${inputClass}`}
          />
          <button
            onClick={handleVincularConta}
            disabled={vinculando || !emailAluno.trim()}
            className={secondaryButtonClass}
          >
            {vinculando ? "Reenviando..." : "Reenviar convite"}
          </button>
        </div>
        {msgVinculo && <div className="mt-2 text-xs text-muted">{msgVinculo}</div>}
      </div>
    );
  }

  return (
    <div className="mb-5 rounded-xl border-2 border-brand bg-brand/5 p-4">
      <div className="mb-1 flex items-center gap-2">
        <span className="shrink-0 rounded-full border border-brand px-2 py-0.5 text-[10px] font-medium text-brand">
          sem conta
        </span>
        <div className="text-sm font-semibold text-ink">Este aluno ainda não tem cadastro no Lumina</div>
      </div>
      <p className="mb-3 text-xs text-muted">
        Envie um convite pro e-mail do aluno. Funciona tanto se ele já tem conta no Lumina quanto
        se ainda vai criar uma - o convite fica esperando o aceite dele nos dois casos.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          type="email"
          value={emailAluno}
          onChange={(e) => setEmailAluno(e.target.value)}
          placeholder="e-mail da conta do aluno"
          className={`min-w-[180px] flex-1 ${inputClass}`}
        />
        <button
          onClick={handleVincularConta}
          disabled={vinculando || !emailAluno.trim()}
          className={primaryButtonClass}
        >
          {vinculando ? "Enviando..." : "Enviar convite"}
        </button>
      </div>
      {msgVinculo && <div className="mt-2 text-xs text-muted">{msgVinculo}</div>}
    </div>
  );
}

function AlunoGeral({
  aluno,
  proximaAula,
  pendencias,
  onUpdateAluno,
  onDesvincular,
}: {
  aluno: Aluno;
  proximaAula: Aula | null;
  pendencias: number;
  onUpdateAluno: (
    fields: Partial<Pick<Aluno, "observacoes" | "nivel_cefr" | "objetivo" | "pontos_fortes" | "pontos_desenvolver">>,
  ) => void;
  onDesvincular: () => void;
}) {
  return (
    <div>
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-surface-2 p-3">
          <div className="text-xs text-muted">Próxima aula</div>
          <div className="mt-1 text-sm text-ink">
            {proximaAula
              ? `${proximaAula.titulo} · ${proximaAula.data}${proximaAula.horario ? ` · ${proximaAula.horario}` : ""}`
              : "Nenhuma agendada"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-2 p-3">
          <div className="text-xs text-muted">Tarefas pendentes</div>
          <div className="mt-1 text-sm text-ink">{pendencias}</div>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Nível (CEFR)</label>
          <select
            defaultValue={aluno.nivel_cefr ?? ""}
            onChange={(e) => onUpdateAluno({ nivel_cefr: (e.target.value || null) as Aluno["nivel_cefr"] })}
            className={inputClass}
          >
            <option value="">Não definido</option>
            {NIVEIS_CEFR.map((n) => (
              <option key={n.key} value={n.key}>
                {n.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>Objetivo</label>
          <select
            defaultValue={aluno.objetivo ?? ""}
            onChange={(e) => onUpdateAluno({ objetivo: (e.target.value || null) as Aluno["objetivo"] })}
            className={inputClass}
          >
            <option value="">Não definido</option>
            {OBJETIVOS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <label className={labelClass}>Observações</label>
      <textarea
        defaultValue={aluno.observacoes ?? ""}
        rows={4}
        onBlur={(e) => onUpdateAluno({ observacoes: e.target.value.trim() || null })}
        placeholder="Progresso, dificuldades, preferências..."
        className={`mb-3 resize-none ${inputClass}`}
      />

      <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Pontos fortes</label>
          <textarea
            defaultValue={aluno.pontos_fortes ?? ""}
            rows={3}
            onBlur={(e) => onUpdateAluno({ pontos_fortes: e.target.value.trim() || null })}
            placeholder="Boa compreensão auditiva, bom vocabulário..."
            className={`resize-none ${inputClass}`}
          />
        </div>
        <div>
          <label className={labelClass}>Pontos a desenvolver</label>
          <textarea
            defaultValue={aluno.pontos_desenvolver ?? ""}
            rows={3}
            onBlur={(e) => onUpdateAluno({ pontos_desenvolver: e.target.value.trim() || null })}
            placeholder="Past Perfect, preposições, pronúncia do TH..."
            className={`resize-none ${inputClass}`}
          />
        </div>
      </div>

      <div className="border-t border-border pt-4">
        <button onClick={onDesvincular} className={dangerLinkClass}>
          Desvincular este aluno de mim
        </button>
      </div>
    </div>
  );
}

function AlunoAulas({
  alunoId,
  novaAulaData,
  onChangeNovaAulaData,
  proximasAulas,
  historicoAulas,
  tarefasAula,
  onAddAula,
  onOpenAula,
}: {
  alunoId: string;
  novaAulaData: string;
  onChangeNovaAulaData: (data: string) => void;
  proximasAulas: Aula[];
  historicoAulas: Aula[];
  tarefasAula: TarefaAula[];
  onAddAula: (fields: CamposNovaAula) => Promise<string | null>;
  onOpenAula: (id: string) => void;
}) {
  const [criandoAula, setCriandoAula] = useState(false);
  const [mostrarTodasProximas, setMostrarTodasProximas] = useState(false);
  const [mostrarTodoHistorico, setMostrarTodoHistorico] = useState(false);
  const LIMITE_PROXIMAS = 3;
  const LIMITE_HISTORICO = 3;

  function AulaRow({ aula }: { aula: Aula }) {
    const pendentes = tarefasAula.filter((t) => t.aula_id === aula.id && !t.concluida).length;
    return (
      <div
        onClick={() => onOpenAula(aula.id)}
        className="flex cursor-pointer items-center justify-between rounded-lg border border-border bg-surface-2 p-2.5 transition hover:border-brand"
      >
        <div>
          <div className="text-sm text-ink">{aula.titulo}</div>
          <div className="text-xs text-muted">
            {aula.data ?? "sem data"}
            {aula.horario ? ` · ${aula.horario}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {pendentes > 0 && <span className="text-xs text-brand">{pendentes} pendente(s)</span>}
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              aula.status === "dada" ? "bg-success text-brand-ink" : "bg-surface-3 text-muted"
            }`}
          >
            {aula.status === "dada" ? "Dada" : "Planejada"}
          </span>
        </div>
      </div>
    );
  }

  const proximasVisiveis = mostrarTodasProximas ? proximasAulas : proximasAulas.slice(0, LIMITE_PROXIMAS);
  const proximasEscondidas = proximasAulas.length - proximasVisiveis.length;
  const historicoVisiveis = mostrarTodoHistorico ? historicoAulas : historicoAulas.slice(0, LIMITE_HISTORICO);
  const historicoEscondido = historicoAulas.length - historicoVisiveis.length;

  return (
    <div>
      <div className="mb-4">
        {criandoAula ? (
          <>
            <FormAula
              data={novaAulaData}
              onChangeData={onChangeNovaAulaData}
              alunoIdFixo={alunoId}
              onAdd={onAddAula}
            />
            <button
              onClick={() => setCriandoAula(false)}
              className="mt-2 text-xs text-muted hover:text-ink"
            >
              Cancelar
            </button>
          </>
        ) : (
          <button onClick={() => setCriandoAula(true)} className={primaryButtonClass}>
            + Nova aula
          </button>
        )}
      </div>

      <div className="mb-2 text-xs font-medium text-muted">Próximas aulas</div>
      <div className="mb-4 flex flex-col gap-2">
        {proximasAulas.length === 0 && (
          <div className="text-sm text-muted">Nenhuma aula agendada.</div>
        )}
        {proximasVisiveis.map((a) => (
          <AulaRow key={a.id} aula={a} />
        ))}
        {proximasEscondidas > 0 && (
          <button
            onClick={() => setMostrarTodasProximas(true)}
            className="text-xs text-brand hover:underline"
          >
            Ver mais {proximasEscondidas}
          </button>
        )}
        {mostrarTodasProximas && proximasAulas.length > LIMITE_PROXIMAS && (
          <button
            onClick={() => setMostrarTodasProximas(false)}
            className="text-xs text-muted hover:underline"
          >
            Ver menos
          </button>
        )}
      </div>

      <div className="mb-2 text-xs font-medium text-muted">Histórico</div>
      <div className="flex flex-col gap-2">
        {historicoAulas.length === 0 && (
          <div className="text-sm text-muted">Nenhuma aula anterior ainda.</div>
        )}
        {historicoVisiveis.map((a) => (
          <AulaRow key={a.id} aula={a} />
        ))}
        {historicoEscondido > 0 && (
          <button
            onClick={() => setMostrarTodoHistorico(true)}
            className="text-xs text-brand hover:underline"
          >
            Ver mais {historicoEscondido}
          </button>
        )}
        {mostrarTodoHistorico && historicoAulas.length > LIMITE_HISTORICO && (
          <button
            onClick={() => setMostrarTodoHistorico(false)}
            className="text-xs text-muted hover:underline"
          >
            Ver menos
          </button>
        )}
      </div>
    </div>
  );
}

function AlunoVocabulario({
  vocabulario,
  onAdd,
  onRemove,
}: {
  vocabulario: Vocabulario[];
  onAdd: (termo: string, significado: string, exemplo: string) => Promise<void>;
  onRemove: (id: string) => void;
}) {
  const [termo, setTermo] = useState("");
  const [significado, setSignificado] = useState("");
  const [exemplo, setExemplo] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleAdd() {
    if (!termo.trim()) return;
    setSaving(true);
    await onAdd(termo.trim(), significado, exemplo);
    setSaving(false);
    setTermo("");
    setSignificado("");
    setExemplo("");
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2 rounded-xl border border-border bg-surface-2 p-3">
        <input
          type="text"
          value={termo}
          onChange={(e) => setTermo(e.target.value)}
          placeholder="Palavra ou expressão..."
          className={`min-w-[140px] flex-1 ${inputClass}`}
        />
        <input
          type="text"
          value={significado}
          onChange={(e) => setSignificado(e.target.value)}
          placeholder="Significado / tradução"
          className={`min-w-[140px] flex-1 ${inputClass}`}
        />
        <input
          type="text"
          value={exemplo}
          onChange={(e) => setExemplo(e.target.value)}
          placeholder="Exemplo de uso (opcional)"
          className={`min-w-[140px] flex-1 ${inputClass}`}
        />
        <button onClick={handleAdd} disabled={saving} className={primaryButtonClass}>
          Adicionar
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {vocabulario.length === 0 && (
          <div className="text-sm text-muted">
            Nenhuma palavra ainda. Palavras novas identificadas pela IA nas aulas gravadas aparecem
            aqui automaticamente.
          </div>
        )}
        {vocabulario.map((v) => (
          <div
            key={v.id}
            className="flex items-start justify-between gap-2 rounded-lg border border-border bg-surface-2 p-2.5"
          >
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-ink">{v.termo}</span>
                {v.aula_id && (
                  <span className="rounded-full border border-teal px-1.5 py-0.5 text-[10px] text-teal">
                    IA
                  </span>
                )}
              </div>
              {v.significado && <div className="text-xs text-muted">{v.significado}</div>}
              {v.exemplo && <div className="text-xs italic text-faint">&ldquo;{v.exemplo}&rdquo;</div>}
            </div>
            <button onClick={() => onRemove(v.id)} title="Remover" className="text-muted hover:text-danger">
              ✕
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlunoPagamentos({
  pagamentos,
  valorPorAulaAtual,
  onAdd,
  onMarcarPago,
  onRemove,
  onGerarRecorrencia,
}: {
  pagamentos: Pagamento[];
  valorPorAulaAtual: number | null;
  onAdd: (valor: number, vencimento: string, observacoes: string) => Promise<void>;
  onMarcarPago: (id: string) => void;
  onRemove: (id: string) => void;
  onGerarRecorrencia: (config: {
    diaVencimento: number;
    quantidade: number;
    modo: "fixo" | "por_aula";
    valorFixo: number;
    valorPorAula: number;
  }) => Promise<void>;
}) {
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [saving, setSaving] = useState(false);

  const [mostrarRecorrencia, setMostrarRecorrencia] = useState(false);
  const [diaVencimento, setDiaVencimento] = useState("10");
  const [quantidade, setQuantidade] = useState("12");
  const [modoCalculo, setModoCalculo] = useState<"fixo" | "por_aula">("fixo");
  const [valorFixoRecorrencia, setValorFixoRecorrencia] = useState("");
  const [valorPorAula, setValorPorAula] = useState(
    valorPorAulaAtual != null ? String(valorPorAulaAtual) : "",
  );
  const [gerando, setGerando] = useState(false);

  async function handleAdd() {
    const num = Number(valor.replace(",", "."));
    if (!num || !vencimento) return;
    setSaving(true);
    await onAdd(num, vencimento, observacoes);
    setSaving(false);
    setValor("");
    setVencimento("");
    setObservacoes("");
  }

  async function handleGerarRecorrencia() {
    const dia = Math.min(31, Math.max(1, Number(diaVencimento) || 1));
    const qtd = Math.min(36, Math.max(1, Number(quantidade) || 1));
    const fixo = Number(valorFixoRecorrencia.replace(",", "."));
    const porAula = Number(valorPorAula.replace(",", "."));

    if (modoCalculo === "fixo" && !fixo) return;
    if (modoCalculo === "por_aula" && !porAula) return;

    setGerando(true);
    await onGerarRecorrencia({
      diaVencimento: dia,
      quantidade: qtd,
      modo: modoCalculo,
      valorFixo: fixo,
      valorPorAula: porAula,
    });
    setGerando(false);
    setMostrarRecorrencia(false);
    setValorFixoRecorrencia("");
  }

  const proximos = pagamentos
    .filter((p) => !p.pago_em)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const historico = pagamentos
    .filter((p) => p.pago_em)
    .sort((a, b) => (b.pago_em ?? "").localeCompare(a.pago_em ?? ""));

  function Row({ p }: { p: Pagamento }) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 p-2.5">
        <div>
          <div className="text-sm text-ink">
            R$ {p.valor.toFixed(2)} · vence {p.vencimento}
          </div>
          {p.observacoes && <div className="text-xs text-muted">{p.observacoes}</div>}
          {p.pago_em && <div className="text-xs text-success">Pago em {p.pago_em}</div>}
        </div>
        <div className="flex items-center gap-2">
          {!p.pago_em && (
            <button onClick={() => onMarcarPago(p.id)} className={secondaryButtonClass}>
              Marcar pago
            </button>
          )}
          <button onClick={() => onRemove(p.id)} title="Remover" className="text-muted hover:text-danger">
            ✕
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2 rounded-xl border border-border bg-surface-2 p-3">
        <input
          type="text"
          inputMode="decimal"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          placeholder="Valor (ex: 150)"
          className={`min-w-[120px] ${inputClass}`}
          style={{ width: "auto" }}
        />
        <input
          type="date"
          value={vencimento}
          onChange={(e) => setVencimento(e.target.value)}
          className={inputClass}
          style={{ width: "auto" }}
        />
        <input
          type="text"
          value={observacoes}
          onChange={(e) => setObservacoes(e.target.value)}
          placeholder="Observação (opcional)"
          className={`min-w-[140px] flex-1 ${inputClass}`}
        />
        <button onClick={handleAdd} disabled={saving} className={primaryButtonClass}>
          Adicionar
        </button>
      </div>

      <div className="mb-4 rounded-xl border border-border bg-surface-2 p-3">
        <button
          onClick={() => setMostrarRecorrencia((v) => !v)}
          className="text-sm font-medium text-ink"
        >
          Gerar cobranças recorrentes {mostrarRecorrencia ? "▲" : "▼"}
        </button>

        {mostrarRecorrencia && (
          <div className="mt-3">
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className={labelClass}>Dia do vencimento</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={diaVencimento}
                  onChange={(e) => setDiaVencimento(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Quantidade de meses</label>
                <input
                  type="number"
                  min={1}
                  max={36}
                  value={quantidade}
                  onChange={(e) => setQuantidade(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="col-span-2">
                <label className={labelClass}>Como calcular o valor</label>
                <select
                  value={modoCalculo}
                  onChange={(e) => setModoCalculo(e.target.value as "fixo" | "por_aula")}
                  className={inputClass}
                >
                  <option value="fixo">Valor fixo todo mês</option>
                  <option value="por_aula">Pelas aulas do calendário (preço por aula)</option>
                </select>
              </div>
            </div>

            {modoCalculo === "fixo" ? (
              <div className="mb-3">
                <label className={labelClass}>Valor mensal (R$)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={valorFixoRecorrencia}
                  onChange={(e) => setValorFixoRecorrencia(e.target.value)}
                  placeholder="Ex: 300"
                  className={inputClass}
                />
              </div>
            ) : (
              <div className="mb-3">
                <label className={labelClass}>Preço por aula (R$)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={valorPorAula}
                  onChange={(e) => setValorPorAula(e.target.value)}
                  placeholder="Ex: 50"
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-muted">
                  O valor de cada mês é esse preço vezes a quantidade de aulas já marcadas no
                  calendário pra esse aluno naquele mês. Meses sem aula agendada ainda geram
                  cobrança de R$ 0,00, que dá pra editar ou remover depois.
                </p>
              </div>
            )}

            <button
              onClick={handleGerarRecorrencia}
              disabled={gerando}
              className={primaryButtonClass}
            >
              {gerando ? "Gerando..." : "Gerar cobranças"}
            </button>
          </div>
        )}
      </div>

      <div className="mb-2 text-xs font-medium text-muted">Próximos pagamentos</div>
      <div className="mb-4 flex flex-col gap-2">
        {proximos.length === 0 && <div className="text-sm text-muted">Nada pendente.</div>}
        {proximos.map((p) => (
          <Row key={p.id} p={p} />
        ))}
      </div>

      <div className="mb-2 text-xs font-medium text-muted">Histórico</div>
      <div className="flex flex-col gap-2">
        {historico.length === 0 && <div className="text-sm text-muted">Nenhum pagamento registrado ainda.</div>}
        {historico.map((p) => (
          <Row key={p.id} p={p} />
        ))}
      </div>
    </div>
  );
}
