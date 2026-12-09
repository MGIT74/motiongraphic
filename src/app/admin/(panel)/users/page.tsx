import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import AdminUsersPanel from "@/components/admin/AdminUsersPanel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gestion des utilisateurs — MotionGraphic", robots: { index: false, follow: false } };

export default async function UsersAdminPage() {
  const client = await createSupabaseServerClient();
  if (!client) redirect("/login");
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/login");
  const { data: profileData } = await client.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
  const profile = profileData as { role?: string; status?: string } | null;
  if (profile?.role !== "admin" || profile?.status === "suspended") redirect("/studio");
  return (
    <div className="text-ink">
      <h1 className="text-2xl font-bold sm:text-3xl">Gestion des utilisateurs</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Comptes privés MotionGraphic. Les invitations partent par email (expiration 14 jours),
        les rôles et les suspensions sont appliqués côté serveur. La clé d&apos;administration
        ne quitte jamais le serveur.
      </p>
      <AdminUsersPanel />
    </div>
  );
}
