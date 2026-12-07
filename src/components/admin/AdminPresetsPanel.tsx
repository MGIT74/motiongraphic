"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Loader2, Power } from "lucide-react";
import { CUSTOM_PRESETS, presetAnimation } from "@/lib/studio/custom-presets";
import { PresetThumb } from "@/components/studio/TemplateLibrary";

/**
 * Templates « sur mesure » livrés avec le Studio (animations de Claude : listes, icônes, images, sons).
 * Leur code est dans le dépôt ; l'admin choisit s'ils sont proposés dans le Studio et au MCP.
 */
export default function AdminPresetsPanel() {
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/site-settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; hidden_presets?: string[]; error?: string }) => {
        if (!j.ok) return setMsg({ ok: false, text: j.error ?? "Lecture impossible." });
        setHidden(Array.isArray(j.hidden_presets) ? j.hidden_presets : []);
      })
      .catch(() => setMsg({ ok: false, text: "Lecture impossible." }));
  }, []);

  const toggle = async (id: string) => {
    if (!hidden || saving) return;
    const next = hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id];
    setSaving(id);
    setMsg(null);
    const res = await fetch("/api/admin/site-settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden_presets: next }) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; hidden_presets?: string[]; error?: string };
    setSaving(null);
    if (!j.ok) return setMsg({ ok: false, text: j.error ?? "Enregistrement impossible." });
    setHidden(j.hidden_presets ?? next);
    setMsg({ ok: true, text: next.includes(id) ? "Dépublié : retiré du Studio et du MCP." : "Publié : visible dans le Studio (onglet Templates) et au MCP." });
  };

  return (
    <section className="mb-8">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Templates sur mesure du Studio</h2>
        <span className="text-xs text-muted">{CUSTOM_PRESETS.length} template{CUSTOM_PRESETS.length > 1 ? "s" : ""}</span>
      </div>
      <p className="mb-4 text-xs leading-relaxed text-muted">
        Animations écrites par Claude, avec réglages avancés (listes, icônes, images, sons). Les textes et la liste se modifient dans le Studio ; le code se met à jour avec le Studio.
      </p>
      {msg ? <p className={`mb-3 text-xs ${msg.ok ? "text-emerald-300" : "text-red-400"}`}>{msg.text}</p> : null}
      <ul className="grid gap-3 sm:grid-cols-2">
        {CUSTOM_PRESETS.map((preset) => {
          const ready = presetAnimation(preset);
          const isHidden = hidden?.includes(preset.id) ?? false;
          const items = ready ? Object.values(ready.values).find(Array.isArray)?.length : undefined;
          return (
            <li key={preset.id} className="overflow-hidden rounded-2xl border border-line bg-surface/60" data-admin-preset={preset.id}>
              <div onMouseEnter={() => setHover(preset.id)} onMouseLeave={() => setHover(null)} className="block">
                <PresetThumb preset={preset} playing={hover === preset.id} />
              </div>
              <div className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-ink">{preset.name}</p>
                  {hidden === null ? null : (
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${isHidden ? "bg-amber-500/10 text-amber-300" : "bg-emerald-500/10 text-emerald-300"}`}>
                      {isHidden ? "Dépublié" : "Publié"}
                    </span>
                  )}
                  <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">{preset.category.label}</span>
                </div>
                <p className="mt-1 text-xs text-muted">{preset.description}</p>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  preset:{preset.id} · {ready ? `${Math.round(ready.duration * 10) / 10} s` : "invalide"}
                  {items ? ` · ${items} éléments` : ""}
                  {preset.speed && preset.speed !== 1 ? ` · vitesse ×${preset.speed}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void toggle(preset.id)}
                    disabled={hidden === null || !!saving}
                    className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-50"
                  >
                    {saving === preset.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Power className="h-3.5 w-3.5" aria-hidden="true" />}
                    {isHidden ? "Publier" : "Dépublier"}
                  </button>
                  <a
                    href="/studio"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-3 text-xs font-medium text-ink hover:border-accent/50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Ouvrir le Studio
                  </a>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
