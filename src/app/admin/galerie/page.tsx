import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import AdminShowcasePanel from "@/components/admin/AdminShowcasePanel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Galerie — MotionGraphic", robots: { index: false, follow: false } };

export default async function ShowcaseAdminPage() {
  const client = await createSupabaseServerClient();
  if (!client) redirect("/login");
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/login");
  const { data: profileData } = await client.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
  const profile = profileData as { role?: string; status?: string } | null;
  if (profile?.role !== "admin" || profile?.status === "suspended") redirect("/studio");
  return (
    <main className="mx-auto min-h-screen max-w-6xl px-5 pb-20 pt-32 text-ink">
      <Link href="/admin" className="text-sm text-muted hover:text-ink">← Administration</Link>
      <h1 className="mt-8 text-3xl font-bold">Galerie de motiongraphic.si</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Vidéos affichées sur la page d&apos;accueil : celles de MotionGraphic et celles que la communauté
        soumet avec leur post X. Rien n&apos;est visible avant votre validation.
      </p>
      <AdminShowcasePanel />
    </main>
  );
}
