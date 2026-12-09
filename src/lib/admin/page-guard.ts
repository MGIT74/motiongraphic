import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export type AdminPageStatus = "ok" | "anon" | "denied" | "unconfigured";

/**
 * Statut de l'utilisateur pour les pages d'administration (session vérifiée par
 * getUser(), rôle et statut lus dans profiles). Les politiques RLS appliquent les
 * mêmes règles côté base : ce garde ne sert qu'à l'affichage.
 */
export async function adminPageStatus(): Promise<AdminPageStatus> {
  if (!isSupabaseConfigured()) return "unconfigured";
  const client = await createSupabaseServerClient();
  if (!client) return "unconfigured";
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return "anon";
  const { data, error } = await client.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
  const profile = data as { role?: string; status?: string } | null;
  if (error || profile?.role !== "admin" || profile?.status === "suspended") return "denied";
  return "ok";
}
