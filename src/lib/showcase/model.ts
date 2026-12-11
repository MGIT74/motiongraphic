/**
 * Galerie publique (motiongraphic.si) : règles partagées — validation des
 * soumissions, sans dépendance serveur (testable).
 */

export const SHOWCASE_MAX_BYTES = 25 * 1024 * 1024;
/** Vidéos exportées du Studio (Full HD, jusqu'à 2 min) : plus lourdes que les envois du site. */
export const STUDIO_SHOWCASE_MAX_BYTES = 100 * 1024 * 1024;
export const SHOWCASE_TYPES = { "video/mp4": "mp4", "video/webm": "webm" } as const;
export type ShowcaseType = keyof typeof SHOWCASE_TYPES;
export const PROMPT_LOCATIONS = ["main", "comments", "separate"] as const;
export type PromptLocation = (typeof PROMPT_LOCATIONS)[number];

/** Comment la vidéo a été faite : avec le Studio MotionGraphic + Claude, ou avec Claude seul. */
export type MadeWith = "studio" | "claude";

/** Réseaux acceptés pour le lien du post. */
export const POST_PLATFORMS = ["x", "instagram", "linkedin", "tiktok", "youtube", "behance", "dribbble", "threads", "bluesky"] as const;
export type PostPlatform = (typeof POST_PLATFORMS)[number];

export interface ShowcasePublicItem {
  id: string;
  source: "community" | "motiongraphic";
  /** studio = publiée depuis le Studio (vérifié) ; claude = faite avec Claude seul. */
  made_with: MadeWith;
  post_platform: PostPlatform | null;
  author_name: string | null;
  /** Comparaison « même prompt, deux résultats » : l'autre vidéo de la paire. */
  compare_with: string | null;
  /** L'auteur accepte que d'autres partent de son projet (« Utiliser ce modèle »). */
  remix_allowed: boolean;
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

const HOSTS: Record<string, PostPlatform> = {
  "x.com": "x",
  "twitter.com": "x",
  "instagram.com": "instagram",
  "linkedin.com": "linkedin",
  "tiktok.com": "tiktok",
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "behance.net": "behance",
  "dribbble.com": "dribbble",
  "threads.net": "threads",
  "threads.com": "threads",
  "bsky.app": "bluesky",
};

/** Noms affichés des réseaux (messages d'erreur, interfaces). */
export const PLATFORM_LABELS: Record<PostPlatform, string> = {
  x: "X",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  youtube: "YouTube",
  behance: "Behance",
  dribbble: "Dribbble",
  threads: "Threads",
  bluesky: "Bluesky",
};

const HANDLE_RE = /^[A-Za-z0-9_.-]{1,60}$/;

/**
 * Lien de post normalisé (https, sans paramètres de suivi), réseau, et identifiant de
 * l'auteur quand le lien le contient ; null si le lien n'est pas celui d'un réseau accepté.
 */
export function parsePostUrl(input: unknown): { url: string; platform: PostPlatform; handle: string | null } | null {
  if (typeof input !== "string" || input.length > 500) return null;
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^(www\.|mobile\.|m\.|[a-z]{2}\.)/, "");
  const platform = HOSTS[host];
  if (!platform) return null;
  const path = u.pathname.replace(/\/+$/, "");
  if (platform === "x") {
    const m = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/([0-9]{5,25})/.exec(u.pathname);
    if (!m || ["i", "home", "search", "intent"].includes(m[1].toLowerCase())) return null;
    return { url: `https://x.com/${m[1]}/status/${m[2]}`, platform, handle: m[1] };
  }
  if (path.length < 2) return null;
  // YouTube : l'identifiant de la vidéo est dans ?v= ; le reste des paramètres est retiré.
  const v = platform === "youtube" ? u.searchParams.get("v") : null;
  const url = `https://${u.hostname.toLowerCase().replace(/^(mobile\.|m\.)/, "")}${path}${v && /^[\w-]{6,20}$/.test(v) ? `?v=${v}` : ""}`;
  const at = /\/@([A-Za-z0-9_.-]{1,60})(?:\/|$)/.exec(path)?.[1];
  const bsky = platform === "bluesky" ? /^\/profile\/([A-Za-z0-9_.-]{1,60})\//.exec(path)?.[1] : undefined;
  const handle = at ?? bsky ?? null;
  return { url, platform, handle: handle && HANDLE_RE.test(handle) ? handle : null };
}

/** Pseudo saisi à la main (sans @), ou null. */
export function cleanHandle(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const h = input.trim().replace(/^@/, "");
  return HANDLE_RE.test(h) ? h : null;
}

/** Nom d'auteur affiché (60 caractères au plus), ou null. */
export function cleanAuthorName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const t = input.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return t ? t.slice(0, 60) : null;
}

export const POST_URL_ERROR = "Lien du post invalide : X, Instagram, LinkedIn, TikTok, YouTube, Behance, Dribbble, Threads ou Bluesky.";

export interface SubmissionInput {
  post_url: string;
  platform: PostPlatform;
  handle: string | null;
  /** Facultatif : le formulaire public ne pose plus la question. */
  prompt_location: PromptLocation | null;
  type: ShowcaseType;
  size: number;
  prompt_text: string | null;
}

/** Valide le corps d'une soumission ; renvoie l'entrée propre ou le message d'erreur (en français). */
export function validateSubmission(body: unknown): { ok: true; value: SubmissionInput } | { ok: false; error: string } {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const post = parsePostUrl(b.post_url);
  if (!post) return { ok: false, error: POST_URL_ERROR };
  const promptLocation = PROMPT_LOCATIONS.includes(b.prompt_location as PromptLocation) ? (b.prompt_location as PromptLocation) : null;
  if (b.rights !== true) return { ok: false, error: "Confirmez que la vidéo est la vôtre et que vous acceptez sa publication." };
  if (typeof b.type !== "string" || !(b.type in SHOWCASE_TYPES)) return { ok: false, error: "Vidéo MP4 ou WebM uniquement." };
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "Fichier vidéo manquant." };
  if (size > SHOWCASE_MAX_BYTES) return { ok: false, error: "Vidéo trop lourde (25 Mo maximum)." };
  const handle = post.handle ?? cleanHandle(b.handle);
  return { ok: true, value: { post_url: post.url, platform: post.platform, handle, prompt_location: promptLocation, type: b.type as ShowcaseType, size, prompt_text: cleanPromptText(b.prompt_text) } };
}

export const pendingKey = (id: string, type: ShowcaseType) => `showcase/pending/${id}.${SHOWCASE_TYPES[type]}`;
export const publishedKey = (pending: string) => pending.replace("showcase/pending/", "showcase/");

/** Origines autorisées à soumettre / lire la galerie (navigateur). */
export function allowedOrigins(): string[] {
  const env = process.env.SHOWCASE_ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
  return env?.length ? env : ["https://motiongraphic.si", "https://www.motiongraphic.si"];
}
