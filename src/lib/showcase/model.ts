/**
 * Galerie publique (motiongraphic.si) : règles partagées — validation des
 * soumissions, sans dépendance serveur (testable).
 */

export const SHOWCASE_MAX_BYTES = 25 * 1024 * 1024;
export const SHOWCASE_TYPES = { "video/mp4": "mp4", "video/webm": "webm" } as const;
export type ShowcaseType = keyof typeof SHOWCASE_TYPES;
export const PROMPT_LOCATIONS = ["main", "comments", "separate"] as const;
export type PromptLocation = (typeof PROMPT_LOCATIONS)[number];

export interface ShowcasePublicItem {
  id: string;
  source: "community" | "motiongraphic";
  video_url: string;
  post_url: string | null;
  author_handle: string | null;
  prompt_location: PromptLocation | null;
  title: string | null;
  prompt_text: string | null;
  published_at: string | null;
}

export const PROMPT_TEXT_MAX = 8000;

/** Texte de prompt nettoyé (optionnel) : null si vide, tronqué à 8000 caractères. */
export function cleanPromptText(input: unknown): string | null {
  if (typeof input !== "string") return null;
   
  const t = input.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return t ? t.slice(0, PROMPT_TEXT_MAX) : null;
}

/** Lien de post X normalisé (x.com, sans paramètres) + identifiant de l'auteur, ou null. */
export function parsePostUrl(input: unknown): { url: string; handle: string } | null {
  if (typeof input !== "string") return null;
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^(www\.|mobile\.)/, "");
  if (host !== "x.com" && host !== "twitter.com") return null;
  const m = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/([0-9]{5,25})\/?/.exec(u.pathname);
  if (!m || ["i", "home", "search", "intent"].includes(m[1].toLowerCase())) return null;
  return { url: `https://x.com/${m[1]}/status/${m[2]}`, handle: m[1] };
}

export interface SubmissionInput {
  post_url: string;
  handle: string;
  prompt_location: PromptLocation;
  type: ShowcaseType;
  size: number;
  prompt_text: string | null;
}

/** Valide le corps d'une soumission ; renvoie l'entrée propre ou le message d'erreur (en français). */
export function validateSubmission(body: unknown): { ok: true; value: SubmissionInput } | { ok: false; error: string } {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const post = parsePostUrl(b.post_url);
  if (!post) return { ok: false, error: "Lien du post X invalide (format attendu : https://x.com/compte/status/…)." };
  if (!PROMPT_LOCATIONS.includes(b.prompt_location as PromptLocation)) return { ok: false, error: "Indiquez où se trouve le prompt." };
  if (b.rights !== true) return { ok: false, error: "Confirmez que la vidéo est la vôtre et que vous acceptez sa publication." };
  if (typeof b.type !== "string" || !(b.type in SHOWCASE_TYPES)) return { ok: false, error: "Vidéo MP4 ou WebM uniquement." };
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "Fichier vidéo manquant." };
  if (size > SHOWCASE_MAX_BYTES) return { ok: false, error: "Vidéo trop lourde (25 Mo maximum)." };
  return { ok: true, value: { post_url: post.url, handle: post.handle, prompt_location: b.prompt_location as PromptLocation, type: b.type as ShowcaseType, size, prompt_text: cleanPromptText(b.prompt_text) } };
}

export const pendingKey = (id: string, type: ShowcaseType) => `showcase/pending/${id}.${SHOWCASE_TYPES[type]}`;
export const publishedKey = (pending: string) => pending.replace("showcase/pending/", "showcase/");

/** Origines autorisées à soumettre / lire la galerie (navigateur). */
export function allowedOrigins(): string[] {
  const env = process.env.SHOWCASE_ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
  return env?.length ? env : ["https://motiongraphic.si", "https://www.motiongraphic.si"];
}
