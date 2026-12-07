import { effectiveTiming, expandParts, soundEvents, SFX_KEYS, type SfxKey } from "./custom-animation";
import { sceneOffsets, type StudioElement, type StudioProject } from "./project-model";
import { blockTimeForContract, speedOf } from "./timing";

/** Fichier d'un son intégré (servi par le Studio, lu par le rendu sur disque). */
export const sfxPath = (sound: SfxKey) => `/sfx/${sound}.mp3`;

export interface SfxEvent {
  /** Instant dans la vidéo (s). */
  t: number;
  sound: SfxKey;
}

/** Instants du contrat où l'élément joue un son (calque dégroupé : seulement les siens). */
function contractSounds(element: StudioElement): { at: number; sound: SfxKey }[] {
  const c = element.custom;
  if (!c) return [];
  const values = element.config.fields;
  if (!c.group) return soundEvents(c, values);
  // Calque dégroupé : le son de son élément de liste ; les sons fixes vont au 1er calque du groupe.
  const own = c.group.part;
  const out: { at: number; sound: SfxKey }[] = [];
  const parts = expandParts(c, values);
  if (parts[0]?.key === own) out.push(...(c.sounds ?? []));
  if (c.auto?.sound && SFX_KEYS.includes(c.auto.sound as SfxKey)) {
    const p = parts.find((x) => x.key === own && x.list === c.auto?.list);
    if (p?.in !== undefined) out.push({ at: p.in + (c.auto.soundDelay ?? 0), sound: c.auto.sound as SfxKey });
  }
  return out;
}

/** Sons de tout le projet, en temps de la vidéo (calques masqués et sons coupés exclus). */
export function projectSfxEvents(project: StudioProject): SfxEvent[] {
  const offsets = sceneOffsets(project);
  const out: SfxEvent[] = [];
  project.scenes.forEach((scene, i) => {
    for (const el of scene.elements) {
      if (!el.custom || el.hidden || el.sfx === false) continue;
      const eff = effectiveTiming(el.custom, el.config.fields);
      const opts = {
        total: eff.duration,
        outAt: eff.outAt,
        elementDuration: Math.min(el.duration, Math.max(0, scene.duration - el.start)),
        timing: el.timing,
        speed: speedOf(el.config.speed),
        offset: el.custom.offset ?? 0,
      };
      for (const s of contractSounds(el)) {
        const local = blockTimeForContract(s.at, opts);
        if (local === null) continue;
        out.push({ t: Math.round((offsets[i] + el.start + local) * 1000) / 1000, sound: s.sound });
      }
    }
  });
  return out.sort((a, b) => a.t - b.t).slice(0, 200);
}
