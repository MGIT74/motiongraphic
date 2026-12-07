import "server-only";
import { getText, putText, r2Config } from "./r2";

/**
 * Réglages de la vitrine motiongraphic.si, stockés dans R2 (settings/site.json) :
 * aucune migration, lus par la page d'accueil via /api/site-settings.
 * Par défaut (fichier absent ou illisible) : maintenance — on ne montre rien par erreur.
 */
export type HomeMode = "maintenance" | "gallery";
export interface SiteSettings {
  home_mode: HomeMode;
  /** Templates « sur mesure » du Studio dépubliés depuis l'admin (ids de CUSTOM_PRESETS). */
  hidden_presets: string[];
  updated_at: string | null;
}

const KEY = "settings/site.json";
export const DEFAULT_SETTINGS: SiteSettings = { home_mode: "maintenance", hidden_presets: [], updated_at: null };

const cleanIds = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{1,60}$/.test(x)))].slice(0, 100) : [];

export async function readSiteSettings(): Promise<SiteSettings> {
  const r2 = r2Config();
  if (!r2) return DEFAULT_SETTINGS;
  try {
    const raw = await getText(r2, KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const j = JSON.parse(raw) as Partial<SiteSettings>;
    return {
      home_mode: j.home_mode === "gallery" ? "gallery" : "maintenance",
      hidden_presets: cleanIds(j.hidden_presets),
      updated_at: typeof j.updated_at === "string" ? j.updated_at : null,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function writeSiteSettings(patch: { home_mode?: HomeMode; hidden_presets?: unknown }): Promise<SiteSettings | null> {
  const r2 = r2Config();
  if (!r2) return null;
  const current = await readSiteSettings();
  const next: SiteSettings = {
    home_mode: patch.home_mode ?? current.home_mode,
    hidden_presets: patch.hidden_presets !== undefined ? cleanIds(patch.hidden_presets) : current.hidden_presets,
    updated_at: new Date().toISOString(),
  };
  return (await putText(r2, KEY, JSON.stringify(next))) ? next : null;
}
