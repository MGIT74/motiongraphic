"use client";

import { useContext, type CSSProperties } from "react";
import type { SceneTransitionType, StudioProject } from "@/lib/studio/project-model";
import { FRAME_SECONDS, roundToFrame, sceneIndexAtTime, sceneOffsets, transitionDurationOf } from "@/lib/studio/project-model";
import ControlledAnimation from "./ControlledAnimation";
import MediaLayer, { MediaRuntimeContext } from "./MediaLayer";
import type { ComponentKey } from "@/types/animation";

/**
 * Rendu d'une scène à un instant donné : fond de scène + calques actifs
 * (le premier élément au fond, le dernier au premier plan). Partagé par le
 * canvas du Studio et la page de rendu vidéo (/render) — même moteur,
 * même image.
 */
export default function StageLayers({
  project,
  time,
}: {
  project: StudioProject;
  time: number;
  /** Conservés pour compatibilité : la sélection se fait désormais sur le canvas (StudioCanvas). */
  selectedElementId?: string | null;
  onSelectElement?: (elementId: string) => void;
}) {
  const sceneIndex = sceneIndexAtTime(project, time);
  const offsets = sceneOffsets(project);
  const sceneStart = offsets[sceneIndex] ?? 0;
  const scene = project.scenes[Math.min(sceneIndex, project.scenes.length - 1)];
  const tDur = transitionDurationOf(project, sceneIndex);
  const inTransition = tDur > 0 && time - sceneStart < tDur && scene.transition;

  const current = <SceneLayers project={project} sceneIndex={sceneIndex} time={time} />;

  // Structure identique avec ou sans transition : les calques de la scène courante ne sont
  // jamais remontés (pas de rechargement de leur bac à sable au début d'une transition).
  const p = inTransition ? easeInOut(Math.min(1, Math.max(0, (time - sceneStart) / tDur))) : 1;
  const styles = inTransition ? transitionStyles(scene.transition!.type, p) : null;
  return (
    <div
      className="absolute inset-0 overflow-hidden"
      // Unités cqw : le flou des transitions suit la taille réelle de la scène (aperçu ou export).
      style={{ containerType: "size" }}
      {...(inTransition ? { "data-canvas-surface": "" } : {})}
    >
      {inTransition ? (
        <div className="absolute inset-0" style={{ pointerEvents: "none", ...styles!.outgoing }}>
          <SceneLayers project={project} sceneIndex={sceneIndex - 1} time={sceneStart} endState />
        </div>
      ) : null}
      <div
        className="absolute inset-0"
        style={styles ? styles.incoming : undefined}
        {...(inTransition ? { "data-scene-transition": scene.transition!.type } : {})}
      >
        {current}
      </div>
    </div>
  );
}

/**
 * Instants des échantillons du flou de mouvement : obturation de 360° (une image : 1/30 s, ou 1/60 s en 60 i/s),
 * 4 échantillons en plus de l'instant courant, répartis vers l'arrière.
 */
export const MOTION_BLUR_SAMPLES = 4;
/** Échantillons actifs pendant la lecture dans le Studio. */
const LIVE_BLUR_SAMPLES = 2;
function blurSamples(localTime: number, fps = 30): number[] {
  const shutter = 1 / fps;
  const out: number[] = [];
  for (let k = 1; k <= MOTION_BLUR_SAMPLES; k++) out.push(Math.max(0, localTime - (shutter * k) / MOTION_BLUR_SAMPLES));
  return out;
}

function easeInOut(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Mouvement + flou d'une scène pendant une transition. Le flou est proportionnel à la largeur
 * de la scène (unités cqw : identique en aperçu et à l'export). Une scène floutée est légèrement
 * agrandie pour que son bord flou (qui laisserait voir du noir) reste hors cadre.
 */
function layerFx(o: { scale?: number; blur?: number; x?: number; opacity?: number }): CSSProperties {
  const blur = o.blur ?? 0;
  const scale = (o.scale ?? 1) * (1 + 0.045 * blur);
  const parts: string[] = [];
  if (o.x) parts.push(`translateX(${o.x.toFixed(3)}%)`);
  if (Math.abs(scale - 1) > 1e-4) parts.push(`scale(${scale.toFixed(4)})`);
  const style: CSSProperties = {};
  if (parts.length) style.transform = parts.join(" ");
  if (blur > 0.01) style.filter = `blur(${blur.toFixed(3)}cqw)`;
  if (o.opacity !== undefined && o.opacity < 1) style.opacity = Math.max(0, o.opacity);
  return style;
}

/**
 * Styles d'une transition à l'avancement `p` (0 → 1, déjà adouci) : la scène sortante
 * (figée dans son état final) ET la scène entrante s'animent, pour un enchaînement fluide.
 * La scène sortante reste opaque dessous ; la scène entrante apparaît par-dessus.
 */
export function transitionStyles(
  type: SceneTransitionType,
  p: number
): { outgoing: CSSProperties; incoming: CSSProperties } {
  const peak = Math.sin(Math.PI * p); // 0 → 1 → 0 : maximum au milieu de la transition
  switch (type) {
    case "fade":
      return { outgoing: {}, incoming: { opacity: p } };
    case "slide-left":
      return {
        outgoing: { transform: `translateX(${-p * 30}%)` },
        incoming: { transform: `translateX(${(1 - p) * 100}%)` },
      };
    case "slide-up":
      return {
        outgoing: { transform: `translateY(${-p * 30}%)` },
        incoming: { transform: `translateY(${(1 - p) * 100}%)` },
      };
    case "wipe":
      return { outgoing: {}, incoming: { clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` } };
    case "zoom":
      return {
        outgoing: layerFx({ scale: 1 + 0.06 * p, blur: p * 0.6 }),
        incoming: layerFx({ scale: 1.12 - 0.12 * p, blur: (1 - p) * 0.6, opacity: p }),
      };
    case "morph":
      // L'ancienne scène grossit et se floute, la nouvelle se pose en douceur et devient nette.
      return {
        outgoing: layerFx({ scale: 1 + 0.14 * p, blur: p * 2.2 }),
        incoming: layerFx({ scale: 1.08 - 0.08 * p, blur: (1 - p) * 2.2, opacity: Math.min(1, p * 1.3) }),
      };
    case "blur":
      return {
        outgoing: layerFx({ blur: p * 1.6 }),
        incoming: layerFx({ blur: (1 - p) * 1.6, opacity: p }),
      };
    case "whip":
      // Glissé rapide : les deux scènes partent ensemble, flou maximal au milieu (effet de vitesse).
      return {
        outgoing: layerFx({ x: -p * 100, blur: peak * 2.4 }),
        incoming: layerFx({ x: (1 - p) * 100, blur: peak * 2.4 }),
      };
    case "zoom-through":
      // On « traverse » la scène sortante : elle s'agrandit fortement, la nouvelle émerge derrière.
      return {
        outgoing: layerFx({ scale: 1 + 1.2 * p, blur: p * 2.5, opacity: 1 - Math.max(0, (p - 0.55) / 0.45) }),
        incoming: layerFx({ scale: 1.25 - 0.25 * p, blur: (1 - p) * 1.8, opacity: Math.min(1, p * 1.4) }),
      };
    default:
      return { outgoing: {}, incoming: {} };
  }
}

function SceneLayers({
  project,
  sceneIndex,
  time,
  endState = false,
}: {
  project: StudioProject;
  sceneIndex: number;
  time: number;
  /** État final de la scène (sous une transition) : chaque calque qui dure jusqu'à la fin, dans son état final. */
  endState?: boolean;
}) {
  const scene = project.scenes[Math.min(sceneIndex, project.scenes.length - 1)];
  const sceneStart = sceneOffsets(project)[sceneIndex] ?? 0;
  const runtime = useContext(MediaRuntimeContext);
  const lightBlur = runtime.playing && !runtime.deterministic;
  const noBlur = !!runtime.lite && !runtime.deterministic;

  const active = endState
    ? scene.elements.filter((el) => !el.hidden && el.start + el.duration >= scene.duration - FRAME_SECONDS / 2)
    : scene.elements.filter((el) => !el.hidden && time >= sceneStart + el.start && time < sceneStart + el.start + el.duration);

  return (
    <div className="absolute inset-0" style={{ backgroundColor: scene.background ?? "#000000" }} data-canvas-surface="">
      {active.map((element, layer) => {
        const localTime = endState ? element.duration : roundToFrame(time - (sceneStart + element.start));
        // Logique « After Effects » : seul le calque le plus bas peint son fond ; les calques au-dessus
        // sont transparents, donc on voit tous les calques superposés en même temps.
        const fill = layer === 0 && element.kind !== "media" ? element.config.backgroundColor : "transparent";
        return (
          <div
            key={element.id}
            className="pointer-events-none absolute inset-0"
            style={{ zIndex: layer + 1, backgroundColor: fill }}
            data-element-wrap=""
          >
            {/* Le fond reste fixe (plein cadre) ; seul le contenu se déplace, se redimensionne et pivote. */}
            <div
              className="absolute"
              data-element-layer={element.id}
              // L'échelle agit sur la mise en page (taille réelle du calque) et non sur un
              // transform : le texte est re-rendu à la bonne taille, donc net.
              style={{
                left: `${element.x - 50 * element.scale}%`,
                top: `${element.y - 50 * element.scale}%`,
                width: `${element.scale * 100}%`,
                height: `${element.scale * 100}%`,
                ...(element.rotation ? { transform: `rotate(${element.rotation}deg)` } : {}),
              }}
            >
              {element.kind === "media" ? (
                <MediaLayer element={element} asset={project.media.find((m) => m.id === element.media?.assetId)} localTime={localTime} />
              ) : (
                <>
                  <ControlledAnimation
                    templateKey={element.templateKey as ComponentKey}
                    config={{ ...element.config, backgroundColor: "transparent" }}
                    localTime={localTime}
                    elementDuration={element.duration}
                    timing={element.timing}
                    custom={element.custom}
                  />
                  {/* Flou de mouvement : instants antérieurs empilés. La couche n° i (0 = l'instant
                   * courant, en dessous) a une opacité 1/(i+1) : le résultat est la moyenne des instants. */}
                  {element.motionBlur && !noBlur
                    ? blurSamples(localTime, runtime.fps).map((t, i) => {
                        // Lecture : 2 échantillons suffisent (les autres restent chargés mais figés et cachés) ;
                        // qualité complète à l'arrêt et à l'export.
                        const off = lightBlur && i >= LIVE_BLUR_SAMPLES;
                        return (
                        <div key={i} className="absolute inset-0" style={off ? { opacity: 0, visibility: "hidden" } : { opacity: 1 / (i + 2) }} aria-hidden="true" data-blur-sample="">
                          <ControlledAnimation
                            templateKey={element.templateKey as ComponentKey}
                            config={{ ...element.config, backgroundColor: "transparent" }}
                            localTime={off ? 0 : t}
                            elementDuration={element.duration}
                            timing={element.timing}
                            custom={element.custom}
                          />
                        </div>
                        );
                      })
                    : null}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Éléments actifs à l'instant t (pour l'état vide du canvas). */
export function activeElementCount(project: StudioProject, time: number): number {
  const sceneIndex = sceneIndexAtTime(project, time);
  const scene = project.scenes[sceneIndex];
  const sceneStart = sceneOffsets(project)[sceneIndex] ?? 0;
  return scene.elements.filter((el) => !el.hidden && time >= sceneStart + el.start && time < sceneStart + el.start + el.duration).length;
}
