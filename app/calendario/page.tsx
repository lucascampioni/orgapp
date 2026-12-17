import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ProfessorShell from "@/components/ProfessorShell";
import CalendarioView from "@/components/CalendarioView";
import type { Aluno, Aula, ErroAula, FeedbackProfessorAula, TarefaAula, Vocabulario } from "@/lib/types";

export default async function CalendarioPage() {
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

  const [
    { data: alunos },
    { data: aulas },
    { data: tarefasAula },
    { data: vocabulario },
    { data: erros },
    { data: feedbackProfessor },
    { data: professor },
  ] = await Promise.all([
    supabase.from("alunos").select("*").order("nome", { ascending: true }),
    supabase.from("aulas").select("*"),
    supabase.from("tarefas_aula").select("*"),
    supabase.from("vocabulario").select("*"),
    supabase.from("erros_aula").select("*"),
    supabase.from("feedback_professor_aula").select("*"),
    supabase.from("professores").select("nome").eq("id", user.id).maybeSingle(),
  ]);

  return (
    <ProfessorShell userEmail={user.email ?? ""} professorNome={professor?.nome}>
      <CalendarioView
        initialAulas={(aulas as Aula[]) ?? []}
        alunos={(alunos as Aluno[]) ?? []}
        initialTarefasAula={(tarefasAula as TarefaAula[]) ?? []}
        initialVocabulario={(vocabulario as Vocabulario[]) ?? []}
        initialErros={(erros as ErroAula[]) ?? []}
        initialFeedbackProfessor={(feedbackProfessor as FeedbackProfessorAula[]) ?? []}
      />
    </ProfessorShell>
  );
}
