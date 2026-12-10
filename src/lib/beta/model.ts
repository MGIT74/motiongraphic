/** Demandes d'accès à la bêta : validation partagée (API publique + admin). */

export const TEAM_SIZES = ["1", "2-10", "11-50", "51-200", "200+"] as const;
export type TeamSize = (typeof TEAM_SIZES)[number];
export type BetaStatus = "pending" | "invited" | "declined";

export interface BetaRequestInput {
  email: string;
  name: string | null;
  company: string;
  website: string | null;
  role: string | null;
  team_size: TeamSize | null;
  use_case: string | null;
  source: string | null;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Adresses personnelles : acceptées, mais signalées dans l'admin (la bêta vise les entreprises). */
export const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.fr", "hotmail.com", "hotmail.fr", "outlook.com", "outlook.fr",
  "live.com", "live.fr", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.fr",
  "orange.fr", "free.fr", "laposte.net", "sfr.fr", "wanadoo.fr",
]);

export const isPersonalEmail = (email: string) => PERSONAL_DOMAINS.has(email.split("@")[1]?.toLowerCase() ?? "");

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

function longText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return t ? t.slice(0, max) : null;
}

/** Site web normalisé (https ajouté si absent), ou null. */
export function cleanWebsite(v: unknown): string | null {
  const t = text(v, 300);
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (!u.hostname.includes(".")) return null;
    return u.href.replace(/\/$/, "").slice(0, 300);
  } catch {
    return null;
  }
}

export function validateBetaRequest(body: unknown): { ok: true; value: BetaRequestInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) return { ok: false, error: "Adresse email invalide." };
  const company = text(b.company, 120);
  if (!company) return { ok: false, error: "Indiquez le nom de votre entreprise." };
  const website = b.website ? cleanWebsite(b.website) : null;
  if (b.website && !website) return { ok: false, error: "Adresse du site invalide." };
  const team = typeof b.team_size === "string" && (TEAM_SIZES as readonly string[]).includes(b.team_size) ? (b.team_size as TeamSize) : null;
  return {
    ok: true,
    value: {
      email,
      name: text(b.name, 80),
      company,
      website,
      role: text(b.role, 80),
      team_size: team,
      use_case: longText(b.use_case, 2000),
      source: text(b.source, 80),
    },
  };
}
