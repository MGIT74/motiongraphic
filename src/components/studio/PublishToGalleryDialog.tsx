"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Sparkles, X } from "lucide-react";
import { parsePostUrl, PLATFORM_LABELS, POST_URL_ERROR } from "@/lib/showcase/model";

/**
 * « Publier dans la galerie » : envoie l'export terminé à la galerie de motiongraphic.si,
 * avec le badge « Studio + Claude ». La vidéo est visible après validation par l'équipe.
 */
export default function PublishToGalleryDialog({ renderId, onClose }: { renderId: string; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [author, setAuthor] = useState("");
  const [postUrl, setPostUrl] = useState("");
  const [rights, setRights] = useState(false);
  const [remix, setRemix] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const post = postUrl.trim() ? parsePostUrl(postUrl) : null;
  const postInvalid = postUrl.trim() !== "" && !post;

  const submit = async () => {
    if (!rights || postInvalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/studio/render/${renderId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || undefined,
          prompt_text: prompt.trim() || undefined,
          author_name: author.trim() || undefined,
          post_url: postUrl.trim() || undefined,
          rights: true,
          remix_allowed: remix,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const field = "w-full rounded-lg border border-line bg-background px-3 py-2 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent";

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="publish-title" className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 text-ink shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="publish-title" className="flex items-center gap-2 text-base font-semibold">
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" /> Publier dans la galerie
            </h2>
            <p className="mt-1 text-xs text-muted">
              Votre vidéo apparaîtra sur motiongraphic.si avec le badge <strong className="text-ink">Studio + Claude</strong>, après validation par
              l&apos;équipe.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full p-1 text-muted hover:text-ink" aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {sent ? (
          <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
            <p className="flex items-center gap-2 font-medium">
              <Check className="h-4 w-4" aria-hidden="true" /> Envoyée !
            </p>
            <p className="mt-1 text-emerald-200/80">Elle sera visible dans la galerie dès qu&apos;elle aura été validée. Merci de partager votre travail.</p>
            <button type="button" onClick={onClose} className="mt-4 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-white">
              Fermer
            </button>
          </div>
        ) : (
          <form
            className="mt-5 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label className="block text-xs text-muted">
              Titre <span className="text-muted/60">(facultatif)</span>
              <input className={`${field} mt-1`} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. : Lancement de notre application" />
            </label>
            <label className="block text-xs text-muted">
              Prompt utilisé avec Claude <span className="text-muted/60">(facultatif, affiché sous la vidéo)</span>
              <textarea className={`${field} mt-1 h-20 resize-none`} value={prompt} maxLength={8000} onChange={(e) => setPrompt(e.target.value)} placeholder="Ce que vous avez demandé à Claude…" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs text-muted">
                Nom affiché <span className="text-muted/60">(facultatif)</span>
                <input className={`${field} mt-1`} value={author} maxLength={60} onChange={(e) => setAuthor(e.target.value)} placeholder="Votre nom ou studio" />
              </label>
              <label className="block text-xs text-muted">
                Lien de votre post <span className="text-muted/60">(facultatif)</span>
                <input className={`${field} mt-1 ${postInvalid ? "border-red-400/60" : ""}`} value={postUrl} onChange={(e) => setPostUrl(e.target.value)} placeholder="X, Instagram, LinkedIn, TikTok…" inputMode="url" />
              </label>
            </div>
            <p className={`text-[11px] ${postInvalid ? "text-red-300" : "text-muted"}`}>
              {postInvalid ? POST_URL_ERROR : post ? `Post ${PLATFORM_LABELS[post.platform]} reconnu${post.handle ? ` · @${post.handle}` : ""}.` : "Astuce : ajoutez #MadeWithMotionGraphic à votre post."}
            </p>
            <label className="flex items-start gap-2 text-xs text-ink">
              <input type="checkbox" className="mt-0.5" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              <span>Cette vidéo est la mienne et j&apos;autorise MotionGraphic à l&apos;afficher dans sa galerie et sur ses réseaux.</span>
            </label>
            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" className="mt-0.5" checked={remix} onChange={(e) => setRemix(e.target.checked)} />
              <span>Autoriser les autres utilisateurs à partir de mon projet (« Utiliser ce modèle »).</span>
            </label>
            {error ? <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p> : null}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} disabled={busy} className="rounded-full px-4 py-2 text-xs text-muted hover:text-ink">
                Annuler
              </button>
              <button
                type="submit"
                disabled={!rights || postInvalid || busy}
                className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {busy ? "Envoi…" : "Publier"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
