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
  updated_at: string | null;
}

const KEY = "settings/site.json";
export const DEFAULT_SETTINGS: SiteSettings = { home_mode: "maintenance", updated_at: null };

export async function readSiteSettings(): Promise<SiteSettings> {
  const r2 = r2Config();
  if (!r2) return DEFAULT_SETTINGS;
  try {
    const raw = await getText(r2, KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const j = JSON.parse(raw) as Partial<SiteSettings>;
    return { home_mode: j.home_mode === "gallery" ? "gallery" : "maintenance", updated_at: typeof j.updated_at === "string" ? j.updated_at : null };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function writeSiteSettings(mode: HomeMode): Promise<SiteSettings | null> {
  const r2 = r2Config();
  if (!r2) return null;
  const next: SiteSettings = { home_mode: mode, updated_at: new Date().toISOString() };
  return (await putText(r2, KEY, JSON.stringify(next))) ? next : null;
}
