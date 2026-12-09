/**
 * Limites de l'export MP4 (partagées entre le Studio et le serveur).
 * La durée est plafonnée pour l'instant : la facturation se fera à la durée exportée.
 */
export const MAX_EXPORT_SECONDS = 120;

/**
 * Rendu en parallèle : 10 machines en temps normal, jusqu'à 20 pour les exports lourds
 * (60 i/s, 4K) afin que chaque machine reste loin de sa limite de 15 min ;
 * au moins 1,5 s de vidéo par morceau.
 */
export const BASE_RENDER_CHUNKS = 10;
export const MAX_RENDER_CHUNKS = 20;
export const MIN_CHUNK_SECONDS = 1.5;
/** Travail maximal par machine, en images 1080p (une image 4K pèse environ 2,5 images 1080p). */
export const MAX_CHUNK_WORK = 360;

export function exportTooLong(durationSeconds: number): boolean {
  return durationSeconds > MAX_EXPORT_SECONDS + 0.01;
}

export function exportLimitMessage(durationSeconds: number): string {
  const s = Math.round(durationSeconds);
  return `La vidéo dure ${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s : l'export est limité à 2 minutes pour l'instant. Raccourcissez-la pour l'exporter.`;
}

/** Qualité de l'export : 1080p ou 4K (texte plus net), 30 ou 60 images par seconde. */
export interface ExportOptions {
  fps: 30 | 60;
  resolution: "1080p" | "4k";
}

/**
 * La version web exporte en Full HD (1080p) ; la 4K est réservée aux futures applications
 * PC / Mac. Le rendu 4K reste prêt côté serveur, activé seulement si `allow4k` est vrai.
 */
export const WEB_ALLOWS_4K = false;

/** Valeurs sûres ; la 4K se fait en 30 i/s (le 60 i/s en 4K serait trop long à rendre). */
export function normalizeExportOptions(
  input: { fps?: unknown; resolution?: unknown } | null | undefined,
  { allow4k = WEB_ALLOWS_4K }: { allow4k?: boolean } = {}
): ExportOptions {
  const resolution = allow4k && input?.resolution === "4k" ? "4k" : "1080p";
  const fps = input?.fps === 60 && resolution !== "4k" ? 60 : 30;
  return { fps, resolution };
}

/** Facteur de taille de sortie (1 = format du projet, 2 = 4K). */
export const resolutionScale = (o: ExportOptions) => (o.resolution === "4k" ? 2 : 1);

/** Découpe [0, frames) en plages contiguës de tailles proches. */
export function planChunks(
  frames: number,
  { fps = 30, weight = 1, maxChunks = MAX_RENDER_CHUNKS }: { fps?: number; weight?: number; maxChunks?: number } = {}
): { start: number; end: number }[] {
  const byLength = Math.min(BASE_RENDER_CHUNKS, Math.floor(frames / Math.round(MIN_CHUNK_SECONDS * fps)));
  const byWork = Math.ceil((frames * weight) / MAX_CHUNK_WORK);
  const count = Math.max(1, Math.min(maxChunks, MAX_RENDER_CHUNKS, Math.max(byLength, byWork)));
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    ranges.push({ start: Math.round((i * frames) / count), end: Math.round(((i + 1) * frames) / count) });
  }
  return ranges;
}
