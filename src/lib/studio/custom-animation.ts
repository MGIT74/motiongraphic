import { validateTemplateCode } from "@/lib/templates/code-safety";
import { computeCodeCapabilities } from "@/lib/templates/capabilities";

/**
 * Animation sur mesure (créée par Claude via MCP, propre à un projet).
 *
 * Le code suit le même contrat que le Template Lab
 * (`window.__MGS_TIMELINE__ = { duration, outAt?, renderAt(time, params) }`) et
 * tourne dans le même bac à sable. Il déclare ses réglages (`fields`) : le
 * panneau de droite du Studio les affiche, et leurs valeurs arrivent dans
 * `params.fields` à chaque image. Le client retouche donc la vidéo sans code.
 */
export const CUSTOM_CODE_KEY = "custom-code";
export const CUSTOM_CODE_MAX = 60_000;

export type CustomFieldType = "text" | "color" | "number";

export interface CustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  /** Partie à laquelle appartient le réglage (affiché quand la partie est sélectionnée). */
  part?: string;
  min?: number;
  max?: number;
  step?: number;
}

/**
 * Partie de l'animation (texte, logo, forme…) : élément marqué `data-part="<key>"`
 * dans le dessin. Le client la sélectionne sur la scène, la déplace, la redimensionne,
 * la tourne ou la masque ; le bac à sable applique ces réglages à chaque image.
 */
export interface CustomPart {
  key: string;
  label: string;
  /** Repères (secondes du contrat) : apparition et sortie de l'élément. */
  in?: number;
  out?: number;
}

/** Réglage de placement d'une partie (relatif au cadre du calque). */
export interface PartOverride {
  /** Décalage en fraction de la largeur / hauteur du calque. */
  dx?: number;
  dy?: number;
  /** Taille (multiplicateur) et rotation (degrés). */
  s?: number;
  r?: number;
  hidden?: boolean;
}

export interface CustomAnimation {
  code: string;
  /** Durée et sortie déclarées par le contrat (s). */
  duration: number;
  outAt?: number;
  fields: CustomField[];
  parts?: CustomPart[];
  /**
   * Calque issu d'un « Dégrouper » : il n'affiche que la partie `part` (les autres
   * sont masquées) et se déplace comme un calque normal. Les calques d'un même
   * `id` peuvent être regroupés.
   */
  group?: { id: string; part: string; linked?: boolean };
  /** Instant du contrat (s) au début du calque : calque « coupé » au début, comme une vidéo. */
  offset?: number;
}

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

export function sanitizeFields(input: unknown): CustomField[] {
  if (!Array.isArray(input)) return [];
  const out: CustomField[] = [];
  const seen = new Set<string>();
  for (const raw of input.slice(0, 24)) {
    if (typeof raw !== "object" || raw === null) continue;
    const f = raw as Record<string, unknown>;
    if (typeof f.key !== "string" || !KEY_RE.test(f.key) || seen.has(f.key)) continue;
    const type: CustomFieldType = f.type === "color" || f.type === "number" ? f.type : "text";
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    seen.add(f.key);
    out.push({
      key: f.key,
      label: typeof f.label === "string" && f.label.trim() ? f.label.trim().slice(0, 60) : f.key,
      type,
      ...(typeof f.part === "string" && KEY_RE.test(f.part) ? { part: f.part } : {}),
      ...(type === "number" && num(f.min) !== undefined ? { min: num(f.min) } : {}),
      ...(type === "number" && num(f.max) !== undefined ? { max: num(f.max) } : {}),
      ...(type === "number" && num(f.step) !== undefined ? { step: num(f.step) } : {}),
    });
  }
  return out;
}

export function sanitizeParts(input: unknown): CustomPart[] {
  if (!Array.isArray(input)) return [];
  const out: CustomPart[] = [];
  const seen = new Set<string>();
  for (const raw of input.slice(0, 30)) {
    if (typeof raw !== "object" || raw === null) continue;
    const p = raw as Record<string, unknown>;
    if (typeof p.key !== "string" || !KEY_RE.test(p.key) || seen.has(p.key)) continue;
    seen.add(p.key);
    const cue = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 600 ? Math.round(v * 1000) / 1000 : undefined);
    const tIn = cue(p.in), tOut = cue(p.out);
    out.push({
      key: p.key,
      label: typeof p.label === "string" && p.label.trim() ? p.label.trim().slice(0, 60) : p.key,
      ...(tIn !== undefined ? { in: tIn } : {}),
      ...(tOut !== undefined && (tIn === undefined || tOut > tIn) ? { out: tOut } : {}),
    });
  }
  return out;
}

/** Réglages de placement des parties : seules les parties déclarées, valeurs bornées. */
export function sanitizePartOverrides(input: unknown, parts: CustomPart[]): Record<string, PartOverride> {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const out: Record<string, PartOverride> = {};
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  for (const p of parts) {
    const o = raw[p.key];
    if (typeof o !== "object" || o === null) continue;
    const v = o as Record<string, unknown>;
    const next: PartOverride = {};
    const dx = num(v.dx, -1.5, 1.5), dy = num(v.dy, -1.5, 1.5), s = num(v.s, 0.1, 6), r = num(v.r, -360, 360);
    if (dx !== undefined && dx !== 0) next.dx = Math.round(dx * 10000) / 10000;
    if (dy !== undefined && dy !== 0) next.dy = Math.round(dy * 10000) / 10000;
    if (s !== undefined && s !== 1) next.s = Math.round(s * 1000) / 1000;
    if (r !== undefined && r !== 0) next.r = Math.round(r * 10) / 10;
    if (v.hidden === true) next.hidden = true;
    if (Object.keys(next).length) out[p.key] = next;
  }
  return out;
}

const PART_LABELS: Record<string, string> = {
  logo: "Logo", title: "Titre", headline: "Titre", subtitle: "Sous-titre", text: "Texte", label: "Légende",
  caption: "Légende", button: "Bouton", cta: "Bouton", number: "Nombre", counter: "Compteur", ring: "Anneau",
  underline: "Soulignement", line: "Ligne", card: "Carte", image: "Image", icon: "Icône", shape: "Forme",
  background: "Fond", badge: "Badge", price: "Prix", date: "Date", name: "Nom", quote: "Citation",
};

/**
 * Parties lues dans le code (data-part="clé" ou setAttribute("data-part", "clé")) et
 * dans les réglages (field.part), quand l'animation ne les déclare pas explicitement.
 */
export function inferParts(code: string, fields: CustomField[] = []): CustomPart[] {
  const keys: string[] = [];
  const add = (k: string | undefined) => {
    if (k && KEY_RE.test(k) && !keys.includes(k) && keys.length < 30) keys.push(k);
  };
  const re = /data-part\\?["']?\s*(?:=|,)\s*\\?["']([a-zA-Z][a-zA-Z0-9_]{0,31})\\?["']/g;
  for (let m = re.exec(code); m; m = re.exec(code)) add(m[1]);
  for (const f of fields) add(f.part);
  return keys.map((key) => ({ key, label: PART_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ") }));
}

/**
 * Parties déclarées dans le contrat lui-même :
 * `window.__MGS_TIMELINE__ = { duration, parts: [{ key: "title", label: "Titre", in: 0.9, out: 3.4 }], renderAt… }`.
 * Lecture textuelle (le serveur n'exécute jamais le code).
 */
export function contractParts(code: string): CustomPart[] {
  const block = /\bparts\s*:\s*\[([\s\S]{0,4000}?)\]/.exec(code)?.[1];
  if (!block) return [];
  const raw: Record<string, unknown>[] = [];
  for (const obj of block.match(/\{[^{}]*\}/g) ?? []) {
    const key = /["']?\bkey["']?\s*:\s*["']([a-zA-Z][a-zA-Z0-9_]{0,31})["']/.exec(obj)?.[1];
    if (!key) continue;
    const label = /["']?\blabel["']?\s*:\s*["']([^"'\n]{1,60})["']/.exec(obj)?.[1];
    const num = (name: string) => {
      const m = new RegExp(`(?:^|[\\s,{])["']?${name}["']?\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)`).exec(obj);
      return m ? Number(m[1]) : undefined;
    };
    raw.push({ key, label: label ?? PART_LABELS[key] ?? key, in: num("in"), out: num("out") });
  }
  return sanitizeParts(raw);
}

/** Problèmes bloquants du code (sécurité + contrat déterministe) ; vide = accepté. */
export function customCodeProblems(code: string): string[] {
  if (code.length > CUSTOM_CODE_MAX) return [`Code trop long (${CUSTOM_CODE_MAX} caractères maximum).`];
  const safety = validateTemplateCode(code);
  const errors = safety.findings.filter((f) => f.level === "error").map((f) => f.message);
  const caps = computeCodeCapabilities(code);
  if (!caps.studioCompatible) errors.push(...caps.reasons);
  // Le contrat doit vraiment déclarer renderAt (pas seulement le nom de l'objet).
  if (!/renderAt\s*[:(]/.test(code)) errors.push("renderAt(time, params) manquant dans le contrat.");
  return errors;
}

/** Durée / sortie lues dans le contrat (`duration: 4.5`, `outAt: 3.7`). */
export function contractTimes(code: string): { duration: number; outAt?: number } {
  const duration = computeCodeCapabilities(code).contractDuration ?? 4;
  const m = code.match(/outAt\s*:\s*([0-9.]+)/);
  const outAt = m ? Number(m[1]) : NaN;
  return { duration, ...(Number.isFinite(outAt) && outAt > 0 && outAt < duration ? { outAt } : {}) };
}

/** Assainit une animation lue en base : null si le code n'est plus acceptable. */
export function sanitizeCustomAnimation(input: unknown): CustomAnimation | null {
  if (typeof input !== "object" || input === null) return null;
  const c = input as Record<string, unknown>;
  if (typeof c.code !== "string" || customCodeProblems(c.code).length > 0) return null;
  const times = contractTimes(c.code);
  const fields = sanitizeFields(c.fields);
  // Parties : déclarées à l'appel, sinon dans le contrat (parts: [...]), sinon déduites des data-part.
  // Les repères du contrat complètent des parties déclarées sans repères.
  const fromContract = contractParts(c.code);
  const declared = sanitizeParts(c.parts);
  const parts = (declared.length ? declared : fromContract.length ? fromContract : inferParts(c.code, fields)).map((p) => {
    if (p.in !== undefined) return p;
    const cue = fromContract.find((q) => q.key === p.key);
    return cue ? { ...p, ...(cue.in !== undefined ? { in: cue.in } : {}), ...(cue.out !== undefined ? { out: cue.out } : {}) } : p;
  });
  const g = c.group as { id?: unknown; part?: unknown; linked?: unknown } | undefined;
  const group =
    g && typeof g.id === "string" && /^[a-zA-Z0-9-]{1,48}$/.test(g.id) && typeof g.part === "string" && parts.some((p) => p.key === g.part)
      ? { id: g.id, part: g.part, ...(g.linked === true ? { linked: true } : {}) }
      : undefined;
  const offset = typeof c.offset === "number" && Number.isFinite(c.offset) && c.offset > 0 ? Math.min(600, Math.round(c.offset * 1000) / 1000) : 0;
  return { code: c.code, ...times, fields, ...(parts.length ? { parts } : {}), ...(group ? { group } : {}), ...(offset ? { offset } : {}) };
}

/** Valeurs des réglages : uniquement les clés déclarées, texte ≤ 300 caractères ou nombre. */
export function sanitizeFieldValues(input: unknown, fields: CustomField[]): Record<string, string | number> {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const out: Record<string, string | number> = {};
  for (const f of fields) {
    const v = raw[f.key];
    if (f.type === "number") {
      const n = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(n)) out[f.key] = Math.min(f.max ?? 1e6, Math.max(f.min ?? -1e6, n));
    } else if (typeof v === "string") {
      out[f.key] = f.type === "color" ? (/^#[0-9a-fA-F]{3,8}$|^transparent$/.test(v) ? v : "#FFFFFF") : v.slice(0, 300);
    }
  }
  return out;
}
