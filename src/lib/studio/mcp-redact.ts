/* Protection des animations de la bibliothèque MotionGraphic dans les réponses MCP.
 * Module pur (testable sans serveur).
 *
 * Les templates « sur mesure » de la bibliothèque (CUSTOM_PRESETS) sont copiés dans le projet
 * quand on les ajoute : leur code se retrouverait sinon en clair dans `get_timeline`. Pour les
 * jetons utilisateurs, ce code (et ses variantes retouchées) est remplacé par une mention : les
 * réglages (textes, couleurs, listes, durées) restent lisibles et modifiables. Le code écrit par
 * l'utilisateur ou son Claude reste visible. Le jeton admin « legacy » n'est pas concerné. */

export const LIBRARY_CODE_NOTICE =
  "(Animation de la bibliothèque MotionGraphic : code non communiqué. Modifiez ses réglages avec update_custom_animation (values).)";

/** Lignes significatives d'un code (espaces ignorés, lignes trop courtes écartées). */
function significantLines(code: string): string[] {
  return code
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 24);
}

/**
 * Vrai si `code` est une animation de la bibliothèque ou une variante retouchée :
 * au moins `threshold` des lignes significatives d'un template s'y retrouvent.
 */
export function isLibraryCode(code: string, libraryCodes: readonly string[], threshold = 0.6): boolean {
  if (!code) return false;
  const present = new Set(significantLines(code));
  for (const lib of libraryCodes) {
    const lines = significantLines(lib);
    if (!lines.length) continue;
    let hit = 0;
    for (const line of lines) if (present.has(line)) hit++;
    if (hit / lines.length >= threshold) return true;
  }
  return false;
}

/**
 * Masque, dans une timeline sérialisée (format compact `codes` + `@code:<clé>`), le code des
 * animations de la bibliothèque. Renvoie un nouvel objet ; l'entrée n'est pas modifiée.
 */
export function redactLibraryCodes<T extends { codes?: Record<string, unknown> }>(timeline: T, libraryCodes: readonly string[]): T {
  if (!timeline || typeof timeline !== "object" || !timeline.codes || typeof timeline.codes !== "object") return timeline;
  const codes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(timeline.codes)) {
    codes[key] = typeof value === "string" && isLibraryCode(value, libraryCodes) ? LIBRARY_CODE_NOTICE : value;
  }
  return { ...timeline, codes };
}
