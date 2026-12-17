"use client";

import { useState } from "react";
import Link from "next/link";
import type { Aluno } from "@/lib/types";
import { DIAS_SEMANA, hojeStr, somarDias } from "@/lib/aulas";
import type { CamposNovaAula } from "@/lib/criar-aulas";
import { inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/ui";

/**
 * Formulário de criar aula (com recorrência), usado tanto na tela de
 * agendar aula quanto na aba "Aulas" do perfil do aluno - mesmo
 * componente nos dois lugares, pra nunca ficarem com campos diferentes.
 * Sem o prop `alunos`, não mostra o seletor (o aluno já está implícito,
 * como na aba do perfil); com ele, mostra o seletor + link de cadastro
 * (como na tela de agendar aula, onde ainda não se sabe qual aluno).
 */
export default function FormAula({
  data,
  onChangeData,
  alunos,
  alunoIdFixo,
  onAdd,
}: {
  data: string;
  onChangeData: (data: string) => void;
  alunos?: Aluno[];
  alunoIdFixo?: string;
  onAdd: (fields: CamposNovaAula) => Promise<string | null>;
}) {
  const [alunoId, setAlunoId] = useState("");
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

  const precisaSelecionarAluno = Boolean(alunos) && !alunoIdFixo;
  const alunoIdEfetivo = alunoIdFixo ?? alunoId;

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

  async function handleAdd() {
    if (!alunoIdEfetivo || !titulo.trim()) return;
    setSaving(true);
    setErro(null);
    setSucesso(false);
    const resultado = await onAdd({
      alunoId: alunoIdEfetivo,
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

      {precisaSelecionarAluno && (
        <div className="mb-2 flex gap-2">
          <select
            value={alunoId}
            onChange={(e) => setAlunoId(e.target.value)}
            className={`flex-1 ${inputClass}`}
          >
            <option value="">Selecione o aluno</option>
            {alunos!.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nome}
              </option>
            ))}
          </select>
          <Link href="/alunos" className={secondaryButtonClass}>
            + Novo aluno
          </Link>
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
        <button
          onClick={handleAdd}
          disabled={saving || !alunoIdEfetivo || !titulo.trim()}
          className={primaryButtonClass}
        >
          {saving ? "Salvando..." : "Criar aula"}
        </button>
      </div>
    </div>
  );
}
