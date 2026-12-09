import type { Metadata } from "next";
import { CircleAlert } from "lucide-react";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import TemplateLab from "@/components/admin/TemplateLab";
import AdminDashboardPage from "@/components/admin/AdminDashboardPage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Template Lab — Administration",
  robots: { index: false, follow: false },
};

/**
 * Template Lab accessible en MODE DÉMONSTRATION (store mémoire) :
 * création/édition/preview/publication de templates interactifs, sans
 * Supabase. En mode Supabase : Template Lab de l'administration (stocké en base, RLS).
 */
export default function AdminLabPage() {
  if (isSupabaseConfigured()) return <AdminDashboardPage tab="lab" />;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-16 pt-32 sm:px-8">
      <header className="mb-6">
        <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-dashed border-accent/30 bg-accent/5 px-4 py-1.5 text-xs text-muted">
          <CircleAlert className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          Mode démonstration — ce labo utilise un store mémoire locale du
          serveur : aucune publication réelle en ligne.
        </p>
        <h1 className="text-3xl font-extrabold tracking-tight">Template Lab</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Créez, prévisualisez et publiez vos propres templates d&apos;animations
          codées : dérivés d&apos;un composant approuvé (dispo immédiatement
          dans la galerie et le Studio) ou de votre code	source (bac à sable
          isolé, pipeline versionné).
        </p>
      </header>
      <TemplateLab backend="demo" />
    </div>
  );
}