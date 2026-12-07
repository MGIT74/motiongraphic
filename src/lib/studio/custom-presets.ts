import { CUSTOM_CODE_KEY, effectiveTiming, sanitizeCustomAnimation, sanitizeFieldValues, type CustomAnimation } from "./custom-animation";
import { brandedConfig, makeDefaultConfig, makeElement, roundToFrame, type BrandKit, type ElementTiming, type StudioElement } from "./project-model";
import { NOTIFICATION_STACK_CODE } from "./presets/notification-stack";

/**
 * Templates « animations sur mesure » livrés avec le Studio : une animation écrite par Claude,
 * avec ses réglages (listes, icônes, images, sons), ajoutée telle quelle depuis l'onglet Templates.
 * Clé de template : `preset:<id>`.
 */
export const PRESET_PREFIX = "preset:";

export interface CustomPreset {
  id: string;
  name: string;
  description: string;
  category: { id: string; label: string };
  code: string;
  fields: unknown[];
  parts: unknown[];
  values: Record<string, unknown>;
  speed?: number;
  motionBlur?: boolean;
}

const NOTIF_ITEM_FIELDS = [
  { key: "source", label: "Application", type: "text" },
  { key: "icon", label: "Icône", type: "icon" },
  { key: "image", label: "Image", type: "image" },
  { key: "title", label: "Titre", type: "text" },
  { key: "body", label: "Message", type: "text" },
  { key: "time", label: "Heure", type: "text" },
  { key: "color", label: "Couleur de l'icône", type: "color" },
];

export const CUSTOM_PRESETS: CustomPreset[] = [
  {
    id: "notification-stack",
    name: "Pile de notifications",
    description: "Notifications façon téléphone qui s'empilent une à une, avec un son à chaque arrivée.",
    category: { id: "notifications", label: "Notifications" },
    code: NOTIFICATION_STACK_CODE,
    fields: [
      { key: "notifs", label: "Notifications", type: "list", itemLabel: "Notification", maxItems: 12, fields: NOTIF_ITEM_FIELDS },
      { key: "interval", label: "Intervalle entre notifications (s)", type: "number", min: 0.3, max: 3, step: 0.05 },
      { key: "bgTop", label: "Couleur du haut", type: "color", part: "fond" },
      { key: "bgBottom", label: "Couleur du bas", type: "color", part: "fond" },
    ],
    parts: [
      { key: "fond", label: "Fond" },
      { key: "card", label: "Notification", list: "notifs" },
    ],
    values: {
      interval: 1.05,
      bgTop: "#F1F1F3",
      bgBottom: "#C2C2C6",
      notifs: [
        { _id: "n1", source: "MotionGraphic", icon: "motiongraphic", image: "", title: "Équipe MotionGraphic", body: "Ta vidéo est prête dans le Studio", time: "maintenant", color: "#0A0A0A" },
        { _id: "n2", source: "Claude", icon: "sparkles", image: "", title: "Claude", body: "Ton motion design est prêt à éditer", time: "1 min", color: "#007AFF" },
        { _id: "n3", source: "Studio", icon: "download", image: "", title: "Export MP4 terminé", body: "Ta vidéo 1080p MotionGraphic est prête", time: "2 min", color: "#0A0A0A" },
        { _id: "n4", source: "Galerie", icon: "globe", image: "", title: "Publiée dans la galerie", body: "Ta vidéo est en ligne sur motiongraphic.si", time: "5 min", color: "#007AFF" },
      ],
    },
    speed: 2,
    motionBlur: true,
  },
];

export const isPresetKey = (key: string) => key.startsWith(PRESET_PREFIX);
export const getPreset = (key: string) => (isPresetKey(key) ? CUSTOM_PRESETS.find((p) => PRESET_PREFIX + p.id === key) ?? null : null);

/** Animation + valeurs prêtes d'un préréglage (validées comme une animation de Claude). */
export function presetAnimation(preset: CustomPreset): { custom: CustomAnimation; values: NonNullable<StudioElement["config"]["fields"]>; duration: number } | null {
  const custom = sanitizeCustomAnimation({ code: preset.code, fields: preset.fields, parts: preset.parts });
  if (!custom) return null;
  const values = sanitizeFieldValues(preset.values, custom.fields) as NonNullable<StudioElement["config"]["fields"]>;
  const duration = roundToFrame(effectiveTiming(custom, values).duration / (preset.speed ?? 1));
  return { custom, values, duration };
}

/** Nouvel élément du Studio pour un préréglage. */
export function makePresetElement(key: string, brand: BrandKit | undefined, opts: { start: number; timing?: ElementTiming }): StudioElement | null {
  const preset = getPreset(key);
  const ready = preset ? presetAnimation(preset) : null;
  if (!preset || !ready) return null;
  const base = brandedConfig({ ...makeDefaultConfig(), text: preset.name, duration: ready.duration, backgroundColor: "transparent" }, "text", brand);
  const element = makeElement(CUSTOM_CODE_KEY, "text", { ...base, backgroundColor: "transparent", fields: ready.values, ...(preset.speed ? { speed: preset.speed } : {}) }, {
    start: opts.start,
    duration: ready.duration,
    label: preset.name,
    timing: opts.timing ?? "fit",
  });
  return { ...element, custom: ready.custom, ...(preset.motionBlur ? { motionBlur: true } : {}) };
}
