"use client";

import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2 } from "lucide-react";

type Mode = "maintenance" | "gallery";

const OPTIONS: { mode: Mode; title: string; text: string }[] = [
  { mode: "maintenance", title: "Maintenance", text: "Seulement « motiongraphic.si » en machine à écrire, au centre de la page. Rien d'autre n'est visible." },
  { mode: "gallery", title: "Galerie publique", text: "Page complète : galerie des vidéos, fenêtre vidéo et formulaire « Soumettre une vidéo »." },
];

/** Mode de la page d'accueil motiongraphic.si (maintenance / galerie). */
export default function AdminSiteSettings() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [updated, setUpdated] = useState<string | null>(null);
  const [saving, setSaving] = useState<Mode | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/site-settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; home_mode?: Mode; updated_at?: string | null; error?: string }) => {
        if (!j.ok) return setMsg(j.error ?? "Lecture impossible.");
        setMode(j.home_mode ?? "maintenance");
        setUpdated(j.updated_at ?? null);
      })
      .catch(() => setMsg("Lecture impossible."));
  }, []);

  const choose = async (next: Mode) => {
    if (next === mode || saving) return;
    setSaving(next);
    setMsg(null);
    const res = await fetch("/api/admin/site-settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ home_mode: next }) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; updated_at?: string; error?: string };
    setSaving(null);
    if (!j.ok) return setMsg(j.error ?? "Enregistrement impossible.");
    setMode(next);
    setUpdated(j.updated_at ?? null);
    setMsg("Enregistré. motiongraphic.si l'applique en moins d'une minute.");
  };

  return (
    <section className="mt-8 rounded-2xl border border-line bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Page d&apos;accueil de motiongraphic.si</h2>
          <p className="mt-1 text-xs text-muted">
            {updated ? `Modifié le ${new Date(updated).toLocaleString("fr-FR")}` : "Par défaut : maintenance."}
          </p>
        </div>
        <div className="flex gap-3 text-xs">
          <a href="https://motiongraphic.si/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Voir le site <ExternalLink className="h-3 w-3" />
          </a>
          <a href="https://motiongraphic.si/?apercu=1" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Aperçu de la galerie <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
      {mode === null && !msg ? (
        <p className="mt-6 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>
      ) : (
        <div className="mt-5 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Mode de la page d'accueil">
          {OPTIONS.map((o) => {
            const on = mode === o.mode;
            return (
              <button
                key={o.mode}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!!saving}
                onClick={() => choose(o.mode)}
                className={`cursor-pointer rounded-xl border p-4 text-left transition-colors disabled:cursor-wait ${on ? "border-accent bg-accent/10" : "border-line hover:border-accent/50"}`}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                  {o.title}
                  {saving === o.mode ? <Loader2 className="h-4 w-4 animate-spin" /> : on ? <Check className="h-4 w-4 text-accent" /> : null}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">{o.text}</span>
              </button>
            );
          })}
        </div>
      )}
      {msg ? <p className="mt-4 text-xs text-muted">{msg}</p> : null}
      <p className="mt-4 text-xs text-muted">
        En maintenance, la galerie reste accessible pour vous avec le lien « Aperçu de la galerie », et vous pouvez continuer à préparer les vidéos dans « Galerie du site ».
      </p>
    </section>
  );
}
