import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import AdminBetaPanel from "@/components/admin/AdminBetaPanel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bêta — MotionGraphic", robots: { index: false, follow: false } };

export default async function AdminBetaPage() {
  const client = await createSupabaseServerClient();
  if (!client) redirect("/login");
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/login");
  const { data: profileData } = await client.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
  const profile = profileData as { role?: string; status?: string } | null;
  if (profile?.role !== "admin" || profile?.status === "suspended") redirect("/studio");
  return (
    <div className="text-ink">
      <h1 className="text-2xl font-bold sm:text-3xl">Demandes de bêta</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Entreprises qui demandent l&apos;accès depuis motiongraphic.si. « Inviter » envoie l&apos;invitation par email : l&apos;entreprise crée son
        compte et accède au Studio.
      </p>
      <AdminBetaPanel />
    </div>
  );
}
