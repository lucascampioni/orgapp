import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ProfessorShell from "@/components/ProfessorShell";
import AlunoPerfil from "@/components/AlunoPerfil";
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

export default async function AlunoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const role = (user.user_metadata as { role?: string } | null)?.role;
  if (role === "aluno") {
    redirect("/");
  }

  const [{ data: aluno }, { data: vinculo }, { data: convite }, { data: aulas }, { data: professor }] =
    await Promise.all([
      supabase.from("alunos").select("*").eq("id", id).single(),
      supabase.from("aluno_professor").select("*").eq("aluno_id", id).single(),
      supabase
        .from("convites")
        .select("*")
        .eq("aluno_id", id)
        .eq("professor_id", user.id)
        .eq("status", "pendente")
        .maybeSingle(),
      supabase
        .from("aulas")
        .select("*")
        .eq("aluno_id", id)
        .order("data", { ascending: true }),
      supabase.from("professores").select("nome").eq("id", user.id).maybeSingle(),
    ]);

  if (!aluno) {
    redirect("/alunos");
  }

  const aulaIds = (aulas ?? []).map((a) => a.id);

  const [
    { data: tarefasAula },
    { data: vocabulario },
    { data: pagamentos },
    { data: erros },
    { data: feedbackProfessor },
  ] = await Promise.all([
    aulaIds.length > 0
      ? supabase
          .from("tarefas_aula")
          .select("*")
          .in("aula_id", aulaIds)
          .order("criado_em", { ascending: true })
      : Promise.resolve({ data: [] as TarefaAula[] }),
    supabase
      .from("vocabulario")
      .select("*")
      .eq("aluno_id", id)
      .order("criado_em", { ascending: false }),
    supabase
      .from("pagamentos")
      .select("*")
      .eq("aluno_id", id)
      .order("vencimento", { ascending: true }),
    supabase
      .from("erros_aula")
      .select("*")
      .eq("aluno_id", id)
      .order("criado_em", { ascending: false }),
    aulaIds.length > 0
      ? supabase.from("feedback_professor_aula").select("*").in("aula_id", aulaIds)
      : Promise.resolve({ data: [] as FeedbackProfessorAula[] }),
  ]);

  return (
    <ProfessorShell userEmail={user.email ?? ""} professorNome={professor?.nome}>
      <AlunoPerfil
        aluno={aluno as Aluno}
        vinculo={(vinculo as AlunoProfessor) ?? null}
        convitePendente={(convite as Convite) ?? null}
        initialAulas={(aulas as Aula[]) ?? []}
        initialTarefasAula={(tarefasAula as TarefaAula[]) ?? []}
        initialVocabulario={(vocabulario as Vocabulario[]) ?? []}
        initialPagamentos={(pagamentos as Pagamento[]) ?? []}
        initialErros={(erros as ErroAula[]) ?? []}
        initialFeedbackProfessor={(feedbackProfessor as FeedbackProfessorAula[]) ?? []}
      />
    </ProfessorShell>
  );
}
