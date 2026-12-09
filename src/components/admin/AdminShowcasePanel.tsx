"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ExternalLink, GitCompare, Loader2, Pencil, Pin, PinOff, Trash2, Upload, Undo2, X } from "lucide-react";
import { PLATFORM_LABELS, type PostPlatform } from "@/lib/showcase/model";

interface Item {
  id: string;
  created_at: string;
  source: "community" | "motiongraphic";
  status: "pending" | "published" | "rejected";
  post_url: string | null;
  author_handle: string | null;
  prompt_location: "main" | "comments" | "separate" | null;
  title: string | null;
  prompt_text?: string | null;
  video_bytes: number | null;
  sort_order: number;
  preview_url: string;
  /** Migration 0019 : absents tant qu'elle n'est pas appliquée. */
  made_with?: "studio" | "claude";
  post_platform?: PostPlatform | null;
  author_name?: string | null;
  compare_with?: string | null;
  remix_allowed?: boolean;
  render_id?: string | null;
}

const itemName = (it: Item) => it.title || it.author_name || (it.author_handle ? `@${it.author_handle}` : "MotionGraphic");

const PROMPT_LABEL = { main: "dans le post", comments: "en commentaire", separate: "post séparé" } as const;
const TABS = [
  { key: "pending", label: "À valider" },
  { key: "published", label: "Publiées" },
  { key: "rejected", label: "Refusées" },
] as const;

/** Modération de la galerie publique (motiongraphic.si). */
export default function AdminShowcasePanel() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Item["status"]>("pending");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/showcase", { cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: Item[]; error?: string };
    if (!json.ok) {
      setError(json.error ?? "Lecture impossible.");
      setItems([]);
      return;
    }
    setError(null);
    setItems(json.items ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial
    void load();
  }, [load]);

  const act = async (id: string, action: string, extra?: Record<string, unknown>) => {
    setBusy(id);
    const res = await fetch(
      `/api/admin/showcase/${id}`,
      action === "delete"
        ? { method: "DELETE" }
        : { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(action === "edit" ? extra : { action }) }
    );
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!json.ok) setError(json.error ?? "Action impossible.");
    await load();
    setBusy(null);
  };

  const shown = (items ?? []).filter((i) => i.status === tab);
  const v19 = (items ?? []).some((i) => i.made_with !== undefined);
  const published = (items ?? []).filter((i) => i.status === "published");
  return (
    <div className="mt-8">
      <AddOwnVideo onDone={load} />
      {items && items.length && !v19 ? (
        <p className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          Appliquez la migration <code>0019_showcase_studio_claude.sql</code> pour les badges « Studio + Claude » / « Claude seul », les liens de
          tous les réseaux, les comparaisons et les publications depuis le Studio.
        </p>
      ) : null}
      {error ? <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p> : null}
      <div className="mt-8 flex gap-2">
        {TABS.map((t) => {
          const n = (items ?? []).filter((i) => i.status === t.key).length;
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`cursor-pointer rounded-full px-4 py-2 text-sm ${tab === t.key ? "bg-accent text-white" : "border border-line text-muted hover:text-ink"}`}>
              {t.label} · {n}
            </button>
          );
        })}
      </div>
      {items === null ? (
        <p className="mt-8 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>
      ) : shown.length === 0 ? (
        <p className="mt-8 text-sm text-muted">Rien ici pour le moment.</p>
      ) : (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((it) => (
            <article key={it.id} className="overflow-hidden rounded-2xl border border-line bg-surface">
              <video src={it.preview_url} className="aspect-video w-full bg-black object-contain" controls muted loop playsInline preload="metadata" />
              <div className="space-y-2 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{itemName(it)}</span>
                  <span className="flex shrink-0 gap-1">
                    {it.made_with ? (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${it.made_with === "studio" ? "bg-accent text-white" : "bg-amber-400/15 text-amber-200"}`}
                        title={it.render_id ? "Publiée depuis un export du Studio (vérifié)" : undefined}
                      >
                        {it.made_with === "studio" ? `Studio + Claude${it.render_id ? " ✓" : ""}` : "Claude seul"}
                      </span>
                    ) : null}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${it.source === "motiongraphic" ? "bg-accent/15 text-accent" : "bg-elevated text-muted"}`}>
                      {it.source === "motiongraphic" ? "MotionGraphic" : "Communauté"}
                    </span>
                  </span>
                </div>
                {it.author_name || it.remix_allowed ? (
                  <p className="text-xs text-muted">
                    {it.author_name ? `Par ${it.author_name}` : ""}
                    {it.author_name && it.remix_allowed ? " · " : ""}
                    {it.remix_allowed ? "« Utiliser ce modèle » autorisé" : ""}
                  </p>
                ) : null}
                <p className="text-xs text-muted">
                  {new Date(it.created_at).toLocaleString("fr-FR")}
                  {it.video_bytes ? ` · ${(it.video_bytes / 1048576).toFixed(1)} Mo` : ""}
                  {it.prompt_location ? ` · prompt ${PROMPT_LABEL[it.prompt_location]}` : ""}
                </p>
                {it.post_url ? (
                  <a href={it.post_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
                    Voir le post {it.post_platform ? PLATFORM_LABELS[it.post_platform] : "X"}
                    {it.author_handle ? ` de @${it.author_handle}` : ""} (vérifier la vidéo et le prompt) <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-2">
                  {it.status !== "published" ? (
                    <Btn busy={busy === it.id} onClick={() => act(it.id, "publish")} primary><Check className="h-3.5 w-3.5" /> Publier</Btn>
                  ) : (
                    <>
                      <Btn busy={busy === it.id} onClick={() => act(it.id, "unpublish")}><Undo2 className="h-3.5 w-3.5" /> Retirer</Btn>
                      <Btn busy={busy === it.id} onClick={() => act(it.id, it.sort_order > 0 ? "unpin" : "pin")}>
                        {it.sort_order > 0 ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />} {it.sort_order > 0 ? "Désépingler" : "Épingler en tête"}
                      </Btn>
                    </>
                  )}
                  {it.status === "pending" ? <Btn busy={busy === it.id} onClick={() => act(it.id, "reject")}><X className="h-3.5 w-3.5" /> Refuser</Btn> : null}
                  <Btn busy={busy === it.id} onClick={() => confirm("Supprimer définitivement cette vidéo ?") && act(it.id, "delete")}><Trash2 className="h-3.5 w-3.5" /> Supprimer</Btn>
                </div>
                {it.made_with ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
                    <label className="flex items-center gap-1.5 text-muted">
                      Faite avec
                      <select
                        value={it.made_with}
                        disabled={busy === it.id}
                        onChange={(e) => act(it.id, "edit", { made_with: e.target.value })}
                        className="h-7 rounded-md border border-line bg-background px-1.5 text-ink"
                      >
                        <option value="studio">Studio + Claude</option>
                        <option value="claude">Claude seul</option>
                      </select>
                    </label>
                    <label className="flex min-w-0 items-center gap-1.5 text-muted" title="Comparaison « même prompt, deux résultats » sur le site">
                      <GitCompare className="h-3.5 w-3.5 shrink-0" />
                      <select
                        value={it.compare_with ?? ""}
                        disabled={busy === it.id}
                        onChange={(e) => act(it.id, "edit", { compare_with: e.target.value || null })}
                        className="h-7 min-w-0 max-w-44 rounded-md border border-line bg-background px-1.5 text-ink"
                      >
                        <option value="">Pas de comparaison</option>
                        {published
                          .filter((o) => o.id !== it.id && o.made_with !== it.made_with)
                          .map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.made_with === "studio" ? "Studio" : "Claude seul"} · {itemName(o)}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                ) : null}
                <EditDetails item={it} onSaved={load} onError={setError} />
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function Btn({ children, onClick, busy, primary }: { children: React.ReactNode; onClick: () => void; busy?: boolean; primary?: boolean }) {
  return (
    <button type="button" disabled={busy} onClick={onClick} className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50 ${primary ? "bg-accent text-white hover:bg-accent/85" : "border border-line text-ink hover:border-accent/50"}`}>
      {children}
    </button>
  );
}

/** Titre + texte du prompt affichés dans la fenêtre de la vidéo sur le site. */
function EditDetails({ item, onSaved, onError }: { item: Item; onSaved: () => void; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(item.title ?? "");
  const [prompt, setPrompt] = useState(item.prompt_text ?? "");
  const [saving, setSaving] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted hover:text-ink">
        <Pencil className="h-3 w-3" /> {item.prompt_text ? "Modifier le titre / le prompt" : "Ajouter le titre / le prompt"}
      </button>
    );
  }
  const save = async () => {
    setSaving(true);
    const res = await fetch(`/api/admin/showcase/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, prompt_text: prompt }) });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    setSaving(false);
    if (!json.ok) return onError(json.error ?? "Enregistrement impossible (migration 0017 appliquée ?).");
    setOpen(false);
    onSaved();
  };
  return (
    <div className="space-y-2 rounded-xl border border-line bg-background p-3">
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Titre (ex. Bouton qui se transforme)" className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-xs" />
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={8000} rows={6} placeholder="Texte du prompt (copié depuis le post X)" className="w-full rounded-lg border border-line bg-surface p-3 font-mono text-[11px] leading-relaxed" />
      <div className="flex gap-2">
        <Btn busy={saving} onClick={save} primary><Check className="h-3.5 w-3.5" /> Enregistrer</Btn>
        <Btn onClick={() => setOpen(false)}>Annuler</Btn>
      </div>
    </div>
  );
}

/** Ajout direct d'une vidéo MotionGraphic (publiée tout de suite). */
function AddOwnVideo({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [postUrl, setPostUrl] = useState("");
  const [prompt, setPrompt] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const send = async () => {
    if (!file) return;
    setMsg(null);
    setProgress(0);
    try {
      const res = await fetch("/api/admin/showcase", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, post_url: postUrl || undefined, prompt_text: prompt || undefined, type: file.type, size: file.size }),
      });
      const json = (await res.json()) as { ok?: boolean; id?: string; upload_url?: string; content_type?: string; error?: string };
      if (!json.ok || !json.upload_url || !json.id) throw new Error(json.error ?? "Envoi refusé.");
      await putWithProgress(json.upload_url, file, json.content_type ?? file.type, setProgress);
      const pub = await fetch(`/api/admin/showcase/${json.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "publish" }) });
      const pj = (await pub.json()) as { ok?: boolean; error?: string };
      if (!pj.ok) throw new Error(pj.error ?? "Publication impossible.");
      setFile(null);
      setTitle("");
      setPostUrl("");
      setPrompt("");
      if (input.current) input.current.value = "";
      setMsg("Vidéo publiée sur le site.");
      onDone();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Erreur.");
    } finally {
      setProgress(null);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="font-semibold">Ajouter une vidéo MotionGraphic</h2>
      <p className="mt-1 text-xs text-muted">MP4 ou WebM, 25 Mo maximum (idéalement 5 à 20 s, en boucle). Publiée directement.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre (optionnel)" maxLength={80} className="h-10 rounded-lg border border-line bg-background px-3 text-sm" />
        <input value={postUrl} onChange={(e) => setPostUrl(e.target.value)} placeholder="Lien du post (X, Instagram, LinkedIn…, optionnel)" className="h-10 rounded-lg border border-line bg-background px-3 text-sm" />
        <input ref={input} type="file" accept="video/mp4,video/webm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs text-muted file:mr-2 file:h-10 file:cursor-pointer file:rounded-lg file:border-0 file:bg-elevated file:px-3 file:text-ink" />
      </div>
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={8000} rows={3} placeholder="Prompt utilisé (optionnel, affiché sur le site avec un bouton Copier)" className="mt-3 w-full rounded-lg border border-line bg-background p-3 font-mono text-xs" />
      <div className="mt-3 flex items-center gap-3">
        <button type="button" disabled={!file || progress !== null} onClick={send} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50">
          {progress !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {progress !== null ? `Envoi ${Math.round(progress * 100)} %` : "Publier"}
        </button>
        {msg ? <span className="text-xs text-muted">{msg}</span> : null}
      </div>
    </section>
  );
}

function putWithProgress(url: string, file: File, type: string, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`R2 a refusé le fichier (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error("Envoi vers R2 impossible (CORS du bucket ?)."));
    xhr.send(file);
  });
}
