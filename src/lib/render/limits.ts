/**
 * Limites de l'export MP4 (partagées entre le Studio et le serveur).
 * La durée est plafonnée pour l'instant : la facturation se fera à la durée exportée.
 */
export const MAX_EXPORT_SECONDS = 120;

/** Rendu en parallèle : au plus 10 machines, au moins 45 images (1,5 s) par morceau. */
export const MAX_RENDER_CHUNKS = 10;
export const MIN_CHUNK_FRAMES = 45;

export function exportTooLong(durationSeconds: number): boolean {
  return durationSeconds > MAX_EXPORT_SECONDS + 0.01;
}

export function exportLimitMessage(durationSeconds: number): string {
  const s = Math.round(durationSeconds);
  return `La vidéo dure ${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s : l'export est limité à 2 minutes pour l'instant. Raccourcissez-la pour l'exporter.`;
}

/** Découpe [0, frames) en plages contiguës de tailles proches. */
export function planChunks(frames: number, maxChunks = MAX_RENDER_CHUNKS): { start: number; end: number }[] {
  const count = Math.max(1, Math.min(maxChunks, MAX_RENDER_CHUNKS, Math.floor(frames / MIN_CHUNK_FRAMES)));
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    ranges.push({ start: Math.round((i * frames) / count), end: Math.round(((i + 1) * frames) / count) });
  }
  return ranges;
}
