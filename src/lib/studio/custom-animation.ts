import { validateTemplateCode } from "@/lib/templates/code-safety";
import { computeCodeCapabilities } from "@/lib/templates/capabilities";
import { CUSTOM_ICONS } from "./custom-icons";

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

/**
 * Types de réglages : texte, couleur, nombre, icône (bibliothèque intégrée),
 * image (une image de l'onglet Médias) et liste (éléments répétables : notifications,
 * étapes, logos… — chaque élément a ses propres sous-réglages).
 */
export type CustomFieldType = "text" | "color" | "number" | "icon" | "image" | "list";

export interface CustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  /** Partie à laquelle appartient le réglage (affiché quand la partie est sélectionnée). */
  part?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Liste : sous-réglages de chaque élément (texte, couleur, nombre, icône, image). */
  fields?: CustomField[];
  /** Liste : nom d'un élément (« Notification ») et nombre maximal d'éléments. */
  itemLabel?: string;
  maxItems?: number;
}

/** Valeur d'un réglage. Liste : tableau d'éléments, chacun avec un identifiant stable `_id`. */
export type ListItem = Record<string, string | number> & { _id: string };
export type FieldValue = string | number | ListItem[];

/**
 * Minutage automatique d'une liste : le 1er élément entre à `lead`, puis un toutes les
 * `step` s (ou la valeur du réglage `stepField`) ; `tail` s après le dernier, l'animation
 * se termine, sa sortie durant `exit` s. Durée et repères suivent le nombre d'éléments.
 * `sound` : son joué à l'entrée de chaque élément (+ `soundDelay`).
 */
export interface AutoTiming {
  list: string;
  lead: number;
  step: number;
  stepField?: string;
  tail: number;
  exit: number;
  sound?: string;
  soundDelay?: number;
}

/** Sons intégrés (public/sfx/<clé>.mp3). */
export const SFX_KEYS = ["notification", "pop", "whoosh", "click", "success"] as const;
export type SfxKey = (typeof SFX_KEYS)[number];
export const SFX_LABELS: Record<SfxKey, string> = { notification: "Notification", pop: "Pop", whoosh: "Whoosh", click: "Clic", success: "Succès" };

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
  /** Partie répétée : une par élément de la liste `list` (clé réelle `<key>_<_id>`). */
  list?: string;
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
  /** Minutage automatique d'une liste (durée et repères suivent le nombre d'éléments). */
  auto?: AutoTiming;
  /** Sons fixes (instants du contrat). */
  sounds?: { at: number; sound: SfxKey }[];
}

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

const FIELD_TYPES: CustomFieldType[] = ["text", "color", "number", "icon", "image", "list"];

export function sanitizeFields(input: unknown, nested = false): CustomField[] {
  if (!Array.isArray(input)) return [];
  const out: CustomField[] = [];
  const seen = new Set<string>();
  for (const raw of input.slice(0, nested ? 12 : 24)) {
    if (typeof raw !== "object" || raw === null) continue;
    const f = raw as Record<string, unknown>;
    if (typeof f.key !== "string" || !KEY_RE.test(f.key) || f.key === "_id" || seen.has(f.key)) continue;
    let type: CustomFieldType = FIELD_TYPES.includes(f.type as CustomFieldType) ? (f.type as CustomFieldType) : "text";
    if (nested && type === "list") type = "text"; // pas de liste dans une liste
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const sub = type === "list" ? sanitizeFields(f.fields, true) : [];
    if (type === "list" && !sub.length) continue;
    seen.add(f.key);
    out.push({
      key: f.key,
      label: typeof f.label === "string" && f.label.trim() ? f.label.trim().slice(0, 60) : f.key,
      type,
      ...(!nested && typeof f.part === "string" && KEY_RE.test(f.part) ? { part: f.part } : {}),
      ...(type === "number" && num(f.min) !== undefined ? { min: num(f.min) } : {}),
      ...(type === "number" && num(f.max) !== undefined ? { max: num(f.max) } : {}),
      ...(type === "number" && num(f.step) !== undefined ? { step: num(f.step) } : {}),
      ...(type === "list" ? { fields: sub } : {}),
      ...(type === "list" && typeof f.itemLabel === "string" && f.itemLabel.trim() ? { itemLabel: f.itemLabel.trim().slice(0, 40) } : {}),
      ...(type === "list" ? { maxItems: Math.max(1, Math.min(30, Math.round(num(f.maxItems) ?? 20))) } : {}),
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
      ...(typeof p.list === "string" && KEY_RE.test(p.list) ? { list: p.list } : {}),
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
function contractPartsRaw(code: string): CustomPart[] {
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
    const list = /["']?\blist["']?\s*:\s*["']([a-zA-Z][a-zA-Z0-9_]{0,31})["']/.exec(obj)?.[1];
    raw.push({ key, label: label ?? PART_LABELS[key] ?? key, in: num("in"), out: num("out"), ...(list ? { list } : {}) });
  }
  return sanitizeParts(raw);
}

/** Problèmes bloquants du code (sécurité + contrat déterministe) ; vide = accepté. */
function customCodeProblemsRaw(code: string): string[] {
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
function contractTimesRaw(code: string): { duration: number; outAt?: number } {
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
    g && typeof g.id === "string" && /^[a-zA-Z0-9-]{1,48}$/.test(g.id) && typeof g.part === "string" &&
    parts.some((p) => p.key === g.part || (p.list && (g.part as string).startsWith(p.key + "_") && /^[a-zA-Z0-9_]{1,64}$/.test(g.part as string)))
      ? { id: g.id, part: g.part, ...(g.linked === true ? { linked: true } : {}) }
      : undefined;
  const offset = typeof c.offset === "number" && Number.isFinite(c.offset) && c.offset > 0 ? Math.min(600, Math.round(c.offset * 1000) / 1000) : 0;
  const auto = sanitizeAuto(c.auto, fields) ?? sanitizeAuto(contractAuto(c.code), fields);
  const sounds = sanitizeSounds(c.sounds) ?? sanitizeSounds(contractSounds(c.code));
  return {
    code: c.code,
    ...times,
    fields,
    ...(parts.length ? { parts } : {}),
    ...(group ? { group } : {}),
    ...(offset ? { offset } : {}),
    ...(auto ? { auto } : {}),
    ...(sounds?.length ? { sounds } : {}),
  };
}

/** Valeur d'un réglage simple (pas une liste), ou undefined si invalide. */
function cleanScalar(f: CustomField, v: unknown): string | number | undefined {
  if (f.type === "number") {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? Math.min(f.max ?? 1e6, Math.max(f.min ?? -1e6, n)) : undefined;
  }
  if (typeof v !== "string") return undefined;
  if (f.type === "color") return /^#[0-9a-fA-F]{3,8}$|^transparent$/.test(v) ? v : "#FFFFFF";
  if (f.type === "icon") return v in CUSTOM_ICONS ? v : undefined;
  if (f.type === "image") return v === "" || /^media:[0-9a-f-]{36}$/.test(v) ? v : undefined;
  return v.slice(0, 300);
}

/** Valeurs des réglages : uniquement les clés déclarées, texte ≤ 300 caractères, nombre, liste d'éléments. */
export function sanitizeFieldValues(input: unknown, fields: CustomField[]): Record<string, FieldValue> {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const out: Record<string, FieldValue> = {};
  for (const f of fields) {
    const v = raw[f.key];
    if (f.type === "list") {
      if (!Array.isArray(v)) continue;
      const seen = new Set<string>();
      out[f.key] = v.slice(0, f.maxItems ?? 20).flatMap((item, i) => {
        if (typeof item !== "object" || item === null) return [];
        const it = item as Record<string, unknown>;
        let id = typeof it._id === "string" && /^[a-zA-Z0-9]{1,16}$/.test(it._id) ? it._id : `i${i}`;
        while (seen.has(id)) id += "x";
        seen.add(id);
        const clean: ListItem = { _id: id };
        for (const sf of f.fields ?? []) {
          const sv = cleanScalar(sf, it[sf.key]);
          if (sv !== undefined) clean[sf.key] = sv;
        }
        return [clean];
      });
      continue;
    }
    const sv = cleanScalar(f, v);
    if (sv !== undefined) out[f.key] = sv;
  }
  return out;
}

/* ----------------------- Minutage automatique, sons ----------------------- */

function sanitizeAuto(input: unknown, fields: CustomField[]): AutoTiming | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const a = input as Record<string, unknown>;
  const list = typeof a.list === "string" ? fields.find((f) => f.key === a.list && f.type === "list") : undefined;
  if (!list) return undefined;
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const stepField = typeof a.stepField === "string" && fields.some((f) => f.key === a.stepField && f.type === "number") ? a.stepField : undefined;
  const sound = typeof a.sound === "string" && (SFX_KEYS as readonly string[]).includes(a.sound) ? (a.sound as SfxKey) : undefined;
  return {
    list: list.key,
    lead: n(a.lead, 0, 30, 0.3),
    step: n(a.step, 0.1, 30, 1),
    ...(stepField ? { stepField } : {}),
    tail: n(a.tail, 0.2, 60, 2),
    exit: n(a.exit, 0, 10, 0.6),
    ...(sound ? { sound, soundDelay: n(a.soundDelay, -1, 2, 0) } : {}),
  };
}

function sanitizeSounds(input: unknown): { at: number; sound: SfxKey }[] | undefined {
  if (!Array.isArray(input)) return undefined;
  return input.slice(0, 40).flatMap((raw) => {
    const s = raw as { at?: unknown; sound?: unknown };
    return typeof s?.at === "number" && Number.isFinite(s.at) && s.at >= 0 && s.at <= 600 && (SFX_KEYS as readonly string[]).includes(String(s.sound))
      ? [{ at: Math.round(s.at * 1000) / 1000, sound: s.sound as SfxKey }]
      : [];
  });
}

/** `auto: { list: "notifs", lead: 0.3, step: 0.9, stepField: "interval", tail: 2.4, exit: 0.6, sound: "notification" }` lu dans le contrat. */
function contractAutoRaw(code: string): Record<string, unknown> | undefined {
  const block = /\bauto\s*:\s*\{([^{}]{0,600})\}/.exec(code)?.[1];
  if (!block) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of ["list", "stepField", "sound"]) {
    const m = new RegExp(`["']?\\b${k}["']?\\s*:\\s*["']([a-zA-Z][a-zA-Z0-9_]{0,31})["']`).exec(block);
    if (m) out[k] = m[1];
  }
  for (const k of ["lead", "step", "tail", "exit", "soundDelay"]) {
    const m = new RegExp(`["']?\\b${k}["']?\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)`).exec(block);
    if (m) out[k] = Number(m[1]);
  }
  return out;
}

/** `sounds: [{ at: 1.2, sound: "whoosh" }]` lu dans le contrat. */
function contractSoundsRaw(code: string): unknown[] | undefined {
  const block = /\bsounds\s*:\s*\[([^\]]{0,2000})\]/.exec(code)?.[1];
  if (!block) return undefined;
  return (block.match(/\{[^{}]*\}/g) ?? []).map((obj) => ({
    at: Number(/["']?\bat["']?\s*:\s*([0-9]+(?:\.[0-9]+)?)/.exec(obj)?.[1]),
    sound: /["']?\bsound["']?\s*:\s*["']([a-z]+)["']/.exec(obj)?.[1],
  }));
}

/** Liste du minutage automatique (éléments), vide sinon. */
function autoItems(custom: CustomAnimation, values: Record<string, unknown> | undefined): ListItem[] {
  const v = custom.auto ? values?.[custom.auto.list] : undefined;
  return Array.isArray(v) ? (v as ListItem[]) : [];
}

function autoStep(custom: CustomAnimation, values: Record<string, unknown> | undefined): number {
  const a = custom.auto!;
  const v = a.stepField ? Number(values?.[a.stepField]) : NaN;
  return Number.isFinite(v) && v > 0 ? Math.min(30, Math.max(0.1, v)) : a.step;
}

/**
 * Durée, sortie et instants d'entrée effectifs : ceux du contrat, ou calculés d'après
 * la liste quand l'animation a un minutage automatique.
 */
export function effectiveTiming(
  custom: CustomAnimation,
  values: Record<string, unknown> | undefined
): { duration: number; outAt?: number; lead?: number; step?: number; count?: number } {
  if (!custom.auto) return { duration: custom.duration, ...(custom.outAt !== undefined ? { outAt: custom.outAt } : {}) };
  const a = custom.auto;
  const count = autoItems(custom, values).length;
  const step = autoStep(custom, values);
  const duration = Math.round((a.lead + Math.max(0, count - 1) * step + a.tail) * 1000) / 1000;
  const outAt = Math.max(0.1, Math.round((duration - a.exit) * 1000) / 1000);
  return { duration, outAt, lead: a.lead, step, count };
}

/** Valeurs envoyées au bac à sable en plus des réglages : minutage effectif (params.auto). */
export function autoParams(custom: CustomAnimation, values: Record<string, unknown> | undefined) {
  if (!custom.auto) return undefined;
  const t = effectiveTiming(custom, values);
  return { lead: t.lead!, step: t.step!, count: t.count!, duration: t.duration, outAt: t.outAt! };
}

/**
 * Parties réelles : les parties fixes, plus une partie par élément des listes
 * (`<key>_<_id>`, nommée d'après l'élément, avec son repère d'entrée calculé).
 */
export function expandParts(custom: CustomAnimation, values: Record<string, unknown> | undefined): CustomPart[] {
  const parts = custom.parts ?? [];
  if (!parts.some((p) => p.list)) return parts;
  const timing = effectiveTiming(custom, values);
  return parts.flatMap((p) => {
    if (!p.list) return [p];
    const field = custom.fields.find((f) => f.key === p.list && f.type === "list");
    const items = values?.[p.list];
    if (!field || !Array.isArray(items)) return [];
    return (items as ListItem[]).map((item, i) => ({
      key: `${p.key}_${item._id}`,
      label: itemDisplayLabel(field, item, i),
      ...(custom.auto?.list === p.list && timing.lead !== undefined ? { in: Math.round((timing.lead + i * (timing.step ?? 0)) * 1000) / 1000 } : {}),
      ...(timing.outAt !== undefined ? { out: timing.outAt } : {}),
      list: p.list,
    }));
  });
}

const LABEL_KEY_ORDER = [/name|nom/i, /app/i, /title|titre/i];

/** Nom affiché d'un élément de liste : son nom / application / titre, sinon « Notification 2 ». */
export function itemDisplayLabel(field: CustomField, item: ListItem, index: number): string {
  const texts = (field.fields ?? []).filter((f) => f.type === "text");
  for (const re of LABEL_KEY_ORDER) {
    const f = texts.find((t) => re.test(t.key) && String(item[t.key] ?? "").trim());
    if (f) return String(item[f.key]).trim().slice(0, 28);
  }
  const first = texts.find((t) => String(item[t.key] ?? "").trim());
  return first ? String(item[first.key]).trim().slice(0, 28) : `${field.itemLabel ?? "Élément"} ${index + 1}`;
}

/** Nom affiché d'une partie fixe : le texte principal de ses réglages (« Claude »), sinon son libellé. */
export function partDisplayLabel(custom: CustomAnimation, values: Record<string, unknown> | undefined, part: CustomPart): string {
  if (part.list) return part.label;
  const texts = custom.fields.filter((f) => f.part === part.key && f.type === "text");
  for (const re of LABEL_KEY_ORDER) {
    const f = texts.find((t) => re.test(t.key) && String(values?.[t.key] ?? "").trim());
    if (f) return String(values?.[f.key]).trim().slice(0, 28);
  }
  return part.label;
}

/** Sons de l'animation (instants du contrat) : sons fixes + un par élément de la liste. */
export function soundEvents(custom: CustomAnimation, values: Record<string, unknown> | undefined): { at: number; sound: SfxKey }[] {
  const out = [...(custom.sounds ?? [])];
  if (custom.auto?.sound) {
    const t = effectiveTiming(custom, values);
    for (let i = 0; i < (t.count ?? 0); i++) out.push({ at: Math.max(0, (t.lead ?? 0) + i * (t.step ?? 0) + (custom.auto.soundDelay ?? 0)), sound: custom.auto.sound as SfxKey });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Identifiant court pour un nouvel élément de liste. */
export function newItemId(existing: string[]): string {
  let n = existing.length + 1;
  let id = `n${n.toString(36)}`;
  while (existing.includes(id)) id = `n${(++n).toString(36)}`;
  return id;
}

/* Analyse du code mémorisée : un même code (calques dégroupés, copies) n'est analysé qu'une fois. */
function memoByCode<T>(fn: (code: string) => T): (code: string) => T {
  const cache = new Map<string, T>();
  return (code: string) => {
    const hit = cache.get(code);
    if (hit !== undefined || cache.has(code)) return hit as T;
    const value = fn(code);
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    cache.set(code, value);
    return value;
  };
}
const contractPartsMemo = memoByCode(contractPartsRaw);
const customCodeProblemsMemo = memoByCode(customCodeProblemsRaw);
// Copies : les appelants peuvent modifier ce qu'ils reçoivent.
export const contractParts = (code: string): CustomPart[] => contractPartsMemo(code).map((p) => ({ ...p }));
export const customCodeProblems = (code: string): string[] => [...customCodeProblemsMemo(code)];
const contractTimesMemo = memoByCode(contractTimesRaw);
export const contractTimes = (code: string) => ({ ...contractTimesMemo(code) });
export const contractAuto = memoByCode(contractAutoRaw);
export const contractSounds = memoByCode(contractSoundsRaw);
