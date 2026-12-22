"use client";

import { blockTimeForContract } from "@/lib/studio/timing";
import { effectiveTiming, expandParts, partDisplayLabel } from "@/lib/studio/custom-animation";
import { useCallback, useMemo, useRef, useState, type DragEvent, type PointerEvent, type WheelEvent } from "react";
import { AudioLines, Eye, EyeOff, Film, Image as ImageIcon, Magnet, Minus, Plus, Sparkles } from "lucide-react";
import type { ProjectAudio, StudioElement, StudioProject } from "@/lib/studio/project-model";
import { MAIN_AUDIO_TRACK, audioClipLength, audioWordsOnTimeline, customLayerFxSource, projectAudioTracks, roundToFrame, sceneOffsets } from "@/lib/studio/project-model";
import { TEMPLATE_DRAG_TYPE } from "./TemplateLibrary";
import { LiveTime, type TimeStore } from "@/lib/studio/clock";

const ZOOM_MIN = 24;
const ZOOM_MAX = 240;
const DEFAULT_ZOOM = 72;
/** Distance (px) en dessous de laquelle un bord s'aimante à un repère. */
const SNAP_PX = 8;
/** Déplacement (px) avant qu'un clic devienne un glissement. */
const DRAG_THRESHOLD_PX = 3;

type DragMode = "move" | "trim-start" | "trim-end";

/** Icône du flou de mouvement (cercle et ses traînées, comme dans After Effects). */
function MotionBlurIcon() {
  return (
    <svg viewBox="0 0 24 24" className="pointer-events-none h-3.5 w-3.5" aria-hidden="true">
      <circle cx="16" cy="12" r="5" fill="currentColor" />
      <circle cx="10.5" cy="12" r="5" fill="currentColor" opacity="0.45" />
      <circle cx="6" cy="12" r="5" fill="currentColor" opacity="0.2" />
    </svg>
  );
}

/** Couleur stable d'un groupe de calques. */
function groupColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 85% 60%)`;
}

interface DragState {
  elementId: string;
  mode: DragMode;
  start: number;
  duration: number;
  /** Repère d'aimantation actif (temps global), pour la ligne guide. */
  guide: number | null;
  /** Ce qui s'est aimanté (« Titre → mot « Studio » »). */
  guideLabel?: string;
}

interface SnapPoint {
  t: number;
  label?: string;
}

/**
 * Instants (relatifs au début du bloc) des repères d'une animation sur mesure,
 * en tenant compte de la vitesse, du mode d'adaptation et de la coupe du début.
 */
function blockCues(
  element: StudioElement,
  over?: { offset?: number; duration?: number }
): { t: number; label: string; kind: "in" | "out" }[] {
  const c = element.custom;
  if (!c?.parts?.length) return [];
  const dur = over?.duration ?? element.duration;
  const eff = effectiveTiming(c, element.config.fields);
  const opts = {
    total: eff.duration,
    outAt: eff.outAt,
    elementDuration: dur,
    timing: element.timing,
    speed: typeof element.config.speed === "number" && element.config.speed > 0 ? Math.min(20, Math.max(0.1, element.config.speed)) : 1,
    offset: over?.offset ?? c.offset ?? 0,
  };
  const own = c.group?.part;
  const out: { t: number; label: string; kind: "in" | "out" }[] = [];
  for (const p of expandParts(c, element.config.fields)) {
    if (own && p.key !== own) continue;
    for (const [v, kind] of [[p.in, "in"], [p.out, "out"]] as const) {
      if (v === undefined) continue;
      const t = blockTimeForContract(v, opts);
      if (t !== null && t > 0.02 && t < dur - 0.02) out.push({ t, label: `${partDisplayLabel(c, element.config.fields, p)} (${kind === "in" ? "entrée" : "sortie"})`, kind });
    }
  }
  return out;
}

/**
 * Timeline : règle temporelle, scènes, pistes Motion (animations) et Médias
 * (images, vidéos) de la scène courante, piste Audio, curseur.
 *
 * Glisser-déposer : seuil anti-clic, aimantation (curseur, bords de scène,
 * autres calques, secondes ; Alt pour désactiver) avec ligne guide, poignées
 * de début et de fin, info-bulle début/durée, zoom (boutons ou Ctrl + molette),
 * dépôt d'un template de la bibliothèque à l'instant visé.
 */
/** Empêche la sélection de texte pendant un glissement. */
function lockTextSelection(on: boolean) {
  document.body.style.userSelect = on ? "none" : "";
}

export default function StudioTimeline({
  project,
  time,
  timeStore,
  duration,
  sceneIndex,
  selectedElementId,
  onSelectElement,
  onSeek,
  onChangeTiming,
  onDeleteElement,
  onToggleHidden,
  onToggleAudioMuted,
  onChangeAudio,
  onChangeSceneDuration,
  onOpenFx,
  onToggleMotionBlur,
  onDropTemplate,
  compact = false,
}: {
  project: StudioProject;
  time: number;
  /** Temps en direct (lecture) : seule la tête de lecture le suit. */
  timeStore?: TimeStore;
  duration: number;
  sceneIndex: number;
  selectedElementId: string | null;
  onSelectElement: (elementId: string | null) => void;
  onSeek: (time: number) => void;
  /** Début et/ou durée d'un élément (temps relatifs à sa scène). */
  /** `gesture` : identifiant du glissement en cours (une étape d'annulation par glissement). */
  onChangeTiming: (sceneId: string, elementId: string, timing: { start: number; duration: number }, gesture: number) => void;
  onDeleteElement: (elementId: string) => void;
  /** Affiche/masque des calques (œil). */
  onToggleHidden?: (elementIds: string[], hidden: boolean) => void;
  /** Coupe/rétablit une piste audio (`key` : « main » pour la musique, sinon l'identifiant de la piste). */
  onToggleAudioMuted?: (key: string) => void;
  /** Déplace / rogne le bloc d'une piste audio (début, décalage dans le fichier, durée). */
  onChangeAudio?: (key: string, patch: Partial<ProjectAudio>, gesture: number) => void;
  /** Glisser la ligne de séparation de scène : change la durée de la scène qui la précède. */
  onChangeSceneDuration?: (sceneIndex: number, duration: number) => void;
  /** Bouton « fx » d'un bloc : ouvre le tiroir des styles pour cet élément. */
  onOpenFx?: (elementId: string) => void;
  /** Active / désactive le flou de mouvement d'un bloc. */
  onToggleMotionBlur?: (elementId: string) => void;
  /** Template déposé depuis la bibliothèque à l'instant global `time`. */
  onDropTemplate?: (templateKey: string, time: number) => void;
  /** Écran étroit : pistes plus basses, libellés en icônes, poignées plus larges (doigt). */
  compact?: boolean;
}) {
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_ZOOM);
  // Mobile : pistes un peu plus basses pour que tout tienne sans défilement vertical.
  const LANE_PX = compact ? 40 : 48;
  const [snapOn, setSnapOn] = useState(true);
  // Pistes audio (musique + pistes en plus) et leurs mots de voix off.
  const audioTracks = useMemo(() => projectAudioTracks(project), [project]);
  const trackWords = useMemo(
    () => audioTracks.map((t) => audioWordsOnTimeline(t.audio, project.media.find((m) => m.id === t.audio.assetId)?.duration, duration)),
    [audioTracks, project.media, duration]
  );
  const audioWords = useMemo(() => trackWords.flat().sort((a, b) => a.t - b.t), [trackWords]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const offsets = useMemo(() => sceneOffsets(project), [project]);
  const scene = project.scenes[sceneIndex];
  const sceneOffset = offsets[sceneIndex] ?? 0;
  // Toutes les scènes sont affichées à la suite : chaque élément est placé à
  // (début de sa scène + son début), et connaît sa scène pour les gestes.
  const owners = useMemo(() => {
    const m = new Map<string, { sceneIndex: number; offset: number }>();
    project.scenes.forEach((sc, i) => sc.elements.forEach((el) => m.set(el.id, { sceneIndex: i, offset: offsets[i] ?? 0 })));
    return m;
  }, [project, offsets]);
  const allElements = useMemo(() => project.scenes.flatMap((sc) => sc.elements), [project]);
  const motionElements = useMemo(() => allElements.filter((el) => el.kind !== "media"), [allElements]);
  const mediaElements = useMemo(() => allElements.filter((el) => el.kind === "media"), [allElements]);
  const motionLanes = useMemo(() => assignLanes(motionElements, owners), [motionElements, owners]);
  const mediaLanes = useMemo(() => assignLanes(mediaElements, owners), [mediaElements, owners]);
  const ownerOf = (id: string) => owners.get(id) ?? { sceneIndex, offset: sceneOffset };

  const motionPx = motionLanes.count * LANE_PX + 8;
  const mediaPx = mediaLanes.count * LANE_PX + 8;
  const motionTop = compact ? 38 : 44; // sous la règle (32px) + marge
  const mediaTop = motionTop + motionPx + 8;
  const audioTop = mediaTop + mediaPx + 8;
  const AUDIO_ROW = compact ? 44 : 52;
  const audioRows = Math.max(1, audioTracks.length);
  const audioPx = audioRows * AUDIO_ROW + 8;
  const totalPx = audioTop + audioPx;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef(0);
  const width = Math.max(duration + 2, 8) * pxPerSec;

  /** Convertit une position pointeur en temps timeline. */
  const timeFromEvent = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      return Math.max(0, Math.min(duration, (clientX - rect.left) / pxPerSec));
    },
    [duration, pxPerSec]
  );

  const scrub = (clientX: number) => onSeek(roundToFrame(timeFromEvent(clientX)));

  /** Glisser le bloc audio : déplacer, rogner le début ou la fin. */
  const onAudioDown = (key: string, mode: "move" | "trim-start" | "trim-end", e: PointerEvent) => {
    const audio = audioTracks.find((t) => t.key === key)?.audio;
    if (!audio || !onChangeAudio || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const assetDur = project.media.find((m) => m.id === audio.assetId)?.duration;
    const len0 = audioClipLength(audio, assetDur, duration);
    const startX = e.clientX;
    const gesture = ++gestureRef.current;
    lockTextSelection(true);
    const onMove = (ev: globalThis.PointerEvent) => {
      const delta = (ev.clientX - startX) / pxPerSec;
      if (mode === "move") {
        const start = Math.max(0, Math.min(duration - 0.5, audio.start + delta));
        onChangeAudio(key, { start: roundToFrame(start) }, gesture);
      } else if (mode === "trim-end") {
        const max = assetDur !== undefined ? assetDur - audio.trimStart : 3600;
        onChangeAudio(key, { length: roundToFrame(Math.max(0.5, Math.min(max, len0 + delta))) }, gesture);
      } else {
        const d = Math.max(-Math.min(audio.start, audio.trimStart), Math.min(len0 - 0.5, delta));
        onChangeAudio(key, { start: roundToFrame(audio.start + d), trimStart: roundToFrame(audio.trimStart + d), length: roundToFrame(len0 - d) }, gesture);
      }
    };
    const onUp = () => {
      lockTextSelection(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /** Glisser le bord droit d'une scène (ligne de séparation) : raccourcit / allonge la séquence. */
  const onSceneEdgeDown = (index: number, e: PointerEvent) => {
    const sc = project.scenes[index];
    if (!sc || !onChangeSceneDuration || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const d0 = sc.duration;
    const snapTo = [sc.elements.reduce((m, el) => Math.max(m, el.start + el.duration), 0)];
    // eslint-disable-next-line react-hooks/immutability -- confiné au gestionnaire de glissement
    document.body.style.userSelect = "none";
    const onMove = (ev: globalThis.PointerEvent) => {
      let next = d0 + (ev.clientX - startX) / pxPerSec;
      if (snapOn && !ev.altKey) for (const p of snapTo) if (Math.abs(next - p) < 0.15) next = p;
      onChangeSceneDuration(index, roundToFrame(Math.max(1, Math.min(600, next))));
    };
    const onUp = () => {
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onPlayheadDown = (e: PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    scrub(e.clientX);
    const onMove = (ev: globalThis.PointerEvent) => scrub(ev.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /** Clic dans une zone vide des pistes : place le curseur et désélectionne. */
  const onEmptyTrackDown = (e: PointerEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.pointerType === "touch") {
      // Au doigt : un balayage fait défiler, seul un toucher place le curseur.
      const sx = e.clientX;
      const sy = e.clientY;
      const cleanup = () => {
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", cleanup);
      };
      const onUp = (ev: globalThis.PointerEvent) => {
        cleanup();
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 10) {
          onSelectElement(null);
          scrub(ev.clientX);
        }
      };
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", cleanup);
      return;
    }
    onSelectElement(null);
    scrub(e.clientX);
  };

  /* --------------------------- zoom (Ctrl + molette) --------------------------- */
  const zoomBy = (factor: number) => setPxPerSec((z) => Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z * factor))));
  const onWheel = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  /* ------------------------------- aimantation -------------------------------- */
  /** Repères (temps relatifs à la scène) pour l'élément `exceptId`. */
  const snapPoints = (exceptId: string): SnapPoint[] => {
    const { sceneIndex: si, offset } = ownerOf(exceptId);
    const scene = project.scenes[si];
    if (!scene) return [];
    const pts: SnapPoint[] = [{ t: 0 }, { t: scene.duration }, { t: roundToFrame(time - offset), label: "curseur" }];
    for (const el of scene.elements) {
      if (el.id === exceptId) continue;
      pts.push({ t: el.start }, { t: el.start + el.duration });
      for (const c of blockCues(el)) pts.push({ t: el.start + c.t, label: c.label });
    }
    for (let s = 1; s < scene.duration; s++) pts.push({ t: s });
    // Mots de la voix off (prioritaires à distance égale : ajoutés en dernier, comparaison stricte inversée plus bas).
    for (const w of audioWords) {
      const t = w.t - offset;
      if (t >= 0 && t <= scene.duration) pts.push({ t, label: `« ${w.w} »` });
    }
    return pts;
  };
  /** Aimante `value` au repère le plus proche (sous SNAP_PX) ; renvoie aussi le repère. */
  const snapValue = (value: number, points: SnapPoint[], enabled: boolean): { value: number; guide: number | null; label?: string; dist: number } => {
    if (!enabled) return { value, guide: null, dist: Infinity };
    let best: SnapPoint | null = null;
    let bestDist = SNAP_PX / pxPerSec;
    for (const p of points) {
      const d = Math.abs(p.t - value);
      if (d <= bestDist && (d < bestDist || p.label)) {
        bestDist = d;
        best = p;
      }
    }
    return best === null ? { value, guide: null, dist: Infinity } : { value: best.t, guide: best.t, label: best.label, dist: bestDist };
  };

  /* ------------------------------ glisser élément ---------------------------- */
  const startElementDrag = (e: PointerEvent, element: StudioElement, mode: DragMode) => {
    const scene = project.scenes[ownerOf(element.id).sceneIndex];
    if (!scene || e.button !== 0) return;
    e.stopPropagation();
    // Au doigt : un élément non sélectionné se sélectionne d'un toucher, et un balayage
    // fait défiler la timeline. Seul l'élément sélectionné se déplace ou se redimensionne.
    if (e.pointerType === "touch" && element.id !== selectedElementId) {
      const sx = e.clientX;
      const sy = e.clientY;
      const cleanup = () => {
        window.removeEventListener("pointerup", onTapUp);
        window.removeEventListener("pointercancel", cleanup);
      };
      const onTapUp = (ev: globalThis.PointerEvent) => {
        cleanup();
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 10) {
          onSelectElement(element.id);
          const own = ownerOf(element.id);
          if (own.sceneIndex !== sceneIndex) onSeek(roundToFrame(own.offset + element.start + 0.05));
        }
      };
      window.addEventListener("pointerup", onTapUp);
      window.addEventListener("pointercancel", cleanup);
      return;
    }
    onSelectElement(element.id);
    // Élément d'une autre scène : le curseur y saute pour que le canvas l'affiche.
    const own = ownerOf(element.id);
    if (own.sceneIndex !== sceneIndex) onSeek(roundToFrame(own.offset + element.start + 0.05));
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const points = snapPoints(element.id);
    const cues = blockCues(element);
    const sceneId = scene.id;
    const maxStart = Math.max(0, scene.duration - 0.2);
    let moved = false;
    let last = { start: element.start, duration: element.duration };
    const gesture = ++gestureRef.current;
    // eslint-disable-next-line react-hooks/immutability -- confiné au gestionnaire de glissement
    document.body.style.userSelect = "none";

    const onMove = (ev: globalThis.PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      moved = true;
      const delta = (ev.clientX - startX) / pxPerSec;
      const snapping = snapOn && !ev.altKey;
      let start = element.start;
      let dur = element.duration;
      let guide: number | null = null;
      let guideLabel: string | undefined;

      if (mode === "move") {
        const raw = Math.max(0, Math.min(maxStart, element.start + delta));
        // Le début, la fin ou un repère du bloc (entrée d'un élément) s'aimante, selon le plus proche.
        const anchors: { at: number; label?: string }[] = [{ at: 0, label: "Début" }, { at: element.duration, label: "Fin" }, ...cues.map((c) => ({ at: c.t, label: c.label }))];
        let bestDist = Infinity;
        start = raw;
        for (const a of anchors) {
          const r = snapValue(raw + a.at, points, snapping);
          if (r.guide !== null && r.dist < bestDist) {
            bestDist = r.dist;
            start = r.value - a.at;
            guide = r.guide;
            guideLabel = r.label ? `${a.label} → ${r.label}` : undefined;
          }
        }
        start = Math.max(0, Math.min(maxStart, start));
      } else if (mode === "trim-end") {
        const end = snapValue(element.start + Math.max(0.5, element.duration + delta), points, snapping);
        dur = Math.max(0.5, Math.min(120, end.value - element.start));
        guide = end.guide;
        guideLabel = end.label;
      } else {
        const end = element.start + element.duration;
        const s = snapValue(Math.max(0, Math.min(end - 0.5, element.start + delta)), points, snapping);
        start = Math.max(0, Math.min(end - 0.5, s.value));
        dur = end - start;
        guide = s.guide;
        guideLabel = s.label;
      }
      last = { start: roundToFrame(start), duration: roundToFrame(dur) };
      setDrag({ elementId: element.id, mode, ...last, guide, guideLabel });
      onChangeTiming(sceneId, element.id, last, gesture);
    };
    const onUp = () => {
      document.body.style.userSelect = "";
      setDrag(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      void last;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /* ------------------------ dépôt depuis la bibliothèque ----------------------- */
  const acceptsTemplate = (e: DragEvent) => Array.from(e.dataTransfer.types).includes(TEMPLATE_DRAG_TYPE);
  const onDragOver = (e: DragEvent) => {
    if (!onDropTemplate || !acceptsTemplate(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropAt(roundToFrame(timeFromEvent(e.clientX)));
  };
  const onDrop = (e: DragEvent) => {
    if (!onDropTemplate || !acceptsTemplate(e)) return;
    e.preventDefault();
    const key = e.dataTransfer.getData(TEMPLATE_DRAG_TYPE);
    setDropAt(null);
    if (key) onDropTemplate(key, roundToFrame(timeFromEvent(e.clientX)));
  };

  const renderBlock = (element: StudioElement, lane: number, isMedia: boolean) => {
    const { sceneIndex: si, offset: sceneOffset } = ownerOf(element.id);
    const scene = project.scenes[si];
    const sceneElements = scene?.elements ?? [];
    const selected = element.id === selectedElementId;
    const active = drag?.elementId === element.id ? drag : null;
    const start = active ? active.start : element.start;
    const dur = active ? active.duration : element.duration;
    const overflow = scene ? Math.max(0, start + dur - scene.duration) : 0;
    const blockWidth = Math.max(28, dur * pxPerSec);
    const tone = isMedia
      ? selected
        ? "border-violet-400 bg-violet-500/30 text-white"
        : "border-violet-500/30 bg-violet-500/10 text-violet-200/80 hover:border-violet-400/60"
      : selected
        ? "border-accent bg-accent/25 text-white"
        : "border-line bg-elevated text-muted hover:border-accent/40";
    const zIndex = sceneElements.findIndex((el) => el.id === element.id) + 1;
    return (
      <div
        key={element.id}
        className={`group absolute flex items-center overflow-hidden rounded-lg border-2 text-[10px] font-semibold uppercase tracking-wider ${active ? "z-20 shadow-lg" : "transition-colors"} ${element.hidden ? "opacity-40" : ""} ${tone}`}
        style={{
          left: (sceneOffset + start) * pxPerSec,
          width: blockWidth,
          top: 4 + lane * LANE_PX,
          height: LANE_PX - 6,
          cursor: active ? "grabbing" : "grab",
          // Non sélectionné : le doigt fait défiler la timeline ; sélectionné : il déplace l'élément.
          touchAction: selected ? "none" : "pan-x",
        }}
        onPointerDown={(event: PointerEvent) => startElementDrag(event, element, "move")}
        onDoubleClick={() => onSeek(roundToFrame(sceneOffset + element.start + 0.05))}
        role="button"
        tabIndex={0}
        aria-label={`Élément ${element.label} — ${element.duration}s`}
        title={`${element.label} — début ${fmt(element.start)} s, durée ${fmt(element.duration)} s (double-clic : aller au début)`}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") onSelectElement(element.id);
        }}
        data-element-kind={isMedia ? "media" : "motion"}
      >
        {/* Poignée de début */}
        <span
          hidden={compact && !selected}
          className={`absolute inset-y-0 left-0 z-10 ${compact ? "w-4" : "w-2.5"} cursor-ew-resize bg-white/10 opacity-60 hover:bg-white/30 group-hover:opacity-100`}
          onPointerDown={(event) => startElementDrag(event, element, "trim-start")}
          aria-label="Début — glisser pour changer le début"
          data-trim="start"
        />
        {isMedia ? <ImageIcon className="ml-3.5 h-3 w-3 shrink-0" aria-hidden="true" /> : null}
        <span
          className="ml-1 shrink-0 rounded bg-black/40 px-1 font-mono text-[9px] leading-4 text-white/80"
          title={`Calque ${zIndex}/${sceneElements.length} — plus le numéro est élevé, plus il est au premier plan`}
        >
          {zIndex}
        </span>
        <span className={`truncate ${isMedia ? "px-1.5" : "pl-1.5 pr-2"}`}>{element.label}</span>
        {/* Groupe de calques : barre de couleur (pleine si liés) */}
        {element.custom?.group ? (
          <span
            className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
            style={{ backgroundColor: groupColor(element.custom.group.id), opacity: element.custom.group.linked ? 1 : 0.4 }}
            aria-hidden="true"
          />
        ) : null}
        {/* Repères d'apparition / de sortie déclarés par l'animation */}
        {element.custom?.parts?.length
          ? (() => {
              const offset = Math.max(0, (element.custom.offset ?? 0) + (active?.mode === "trim-start" ? start - element.start : 0));
              return blockCues(element, { offset, duration: dur })
                .map((c, i) => (
                  <span
                    key={i}
                    className="absolute bottom-0 top-0 z-[5] w-[7px] -translate-x-1/2 cursor-help"
                    style={{ left: c.t * pxPerSec }}
                    title={`${c.label} à ${fmt(element.start + c.t)} s`}
                    data-cue={c.kind}
                  >
                    <span className={`absolute inset-y-0 left-[3px] w-px ${c.kind === "in" ? "bg-amber-300/80" : "bg-white/40"}`} />
                    <span className={`absolute left-[1px] top-0 h-[5px] w-[5px] rotate-45 ${c.kind === "in" ? "bg-amber-300" : "bg-white/60"}`} />
                  </span>
                ));
            })()
          : null}
        {/* Partie au-delà de la fin de la scène : coupée à l'export */}
        {overflow > 0 ? (
          <span
            className="pointer-events-none absolute inset-y-0 right-0 bg-[repeating-linear-gradient(135deg,rgba(248,113,113,0.35)_0_4px,transparent_4px_8px)]"
            style={{ width: Math.min(blockWidth, overflow * pxPerSec) }}
            title="Au-delà de la fin de la scène : non visible"
          />
        ) : null}
        {/* Poignée de fin */}
        <span
          hidden={compact && !selected}
          className={`absolute inset-y-0 right-0 z-10 ${compact ? "w-4" : "w-2.5"} cursor-ew-resize bg-white/10 opacity-60 hover:bg-white/30 group-hover:opacity-100`}
          onPointerDown={(event) => startElementDrag(event, element, "trim-end")}
          aria-label="Trim droit — glisser pour changer la durée"
          data-trim="end"
        />
        {onToggleMotionBlur && !isMedia ? (
          <span
            role="button"
            aria-pressed={!!element.motionBlur}
            className={`absolute z-10 inline-flex h-5 w-6 cursor-pointer items-center justify-center rounded-md transition-opacity ${onOpenFx && (!element.custom || customLayerFxSource(element)) ? "right-[52px]" : "right-4"} ${element.motionBlur ? "bg-accent text-white opacity-100" : selected ? "bg-accent/30 text-white opacity-100" : "bg-black/40 text-white/80 opacity-0 group-hover:opacity-90"} hover:opacity-100`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onToggleMotionBlur(element.id)}
            title={element.motionBlur ? "Flou de mouvement activé (cliquer pour désactiver)" : "Activer le flou de mouvement"}
          >
            <MotionBlurIcon />
          </span>
        ) : null}
        {onOpenFx && !isMedia && (!element.custom || customLayerFxSource(element)) ? (
          <span
            role="button"
            className={`absolute right-4 z-10 inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[10px] font-bold normal-case tracking-normal transition-opacity ${selected ? "bg-accent/30 text-white opacity-100" : "bg-black/40 text-accent opacity-0 group-hover:opacity-90"} hover:opacity-100`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => {
              onSelectElement(element.id);
              onOpenFx(element.id);
            }}
            title="Styles et animations (fx)"
          >
            <Sparkles className="pointer-events-none h-3 w-3" aria-hidden="true" />
            fx
          </span>
        ) : null}
      </div>
    );
  };

  const draggedTooltip = drag ? (
    <span
      className="pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded-md bg-black/85 px-2 py-1 font-mono text-[10px] text-white shadow-lg"
      style={{ left: (ownerOf(drag.elementId).offset + drag.start + drag.duration / 2) * pxPerSec, top: 6 }}
      data-drag-tooltip
    >
      {drag.mode === "trim-end" ? `Durée ${fmt(drag.duration)} s` : drag.mode === "trim-start" ? `Début ${fmt(drag.start)} s · durée ${fmt(drag.duration)} s` : `Début ${fmt(drag.start)} s → fin ${fmt(drag.start + drag.duration)} s`}
      {drag.guideLabel ? <span className="ml-1.5 text-amber-300">· {drag.guideLabel}</span> : null}
    </span>
  ) : null;

  const lanes = [
    { id: "motion", label: "Motion", icon: Film, height: motionPx + 12 },
    { id: "media", label: "Médias", icon: ImageIcon, height: mediaPx + 12 },
    { id: "audio", label: "Audio", icon: AudioLines, height: audioPx },
  ];

  return (
    <div className="relative shrink-0 border-t border-line bg-surface/60" style={{ height: compact ? Math.min(totalPx, 320) : Math.min(totalPx, 360) }}>
      {/* Outils : zoom + aimantation */}
      <div className={`absolute z-40 flex items-center gap-1 rounded-full border border-line bg-surface/95 px-1 py-0.5 shadow ${compact ? "bottom-1 right-1" : "right-3 top-1"}`}>
        <button type="button" onClick={() => setSnapOn((v) => !v)} className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-medium ${snapOn ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"}`} aria-pressed={snapOn} title="Aimantation (maintenir Alt pour la suspendre)">
          <Magnet className="h-3 w-3" aria-hidden="true" /> Aimant
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.25)} className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-muted hover:text-ink" aria-label="Dézoomer la timeline">
          <Minus className="h-3 w-3" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setPxPerSec(DEFAULT_ZOOM)} className="h-6 cursor-pointer rounded-full px-1 font-mono text-[10px] text-muted hover:text-ink" title="Zoom par défaut (Ctrl + molette pour zoomer)">
          {Math.round((pxPerSec / DEFAULT_ZOOM) * 100)} %
        </button>
        <button type="button" onClick={() => zoomBy(1.25)} className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-muted hover:text-ink" aria-label="Zoomer la timeline">
          <Plus className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      <div
        className={`relative h-full overflow-x-auto ${compact ? "overflow-y-hidden overscroll-contain" : "overflow-y-auto"}`}
        style={compact ? { touchAction: "pan-x" } : undefined}
        onWheel={onWheel}
        data-timeline-scroll
      >
        <div className="flex min-w-max" style={{ height: totalPx }}>
          {/* Colonne des labels de pistes */}
          <div className={`sticky left-0 z-30 shrink-0 border-r border-line bg-surface ${compact ? "w-9" : "w-28"}`}>
            <div className={`flex h-8 items-center border-b border-line font-mono text-[10px] text-muted ${compact ? "justify-center px-0" : "px-3"}`}>
              {compact ? project.scenes.length : `TL · ${project.scenes.length} scènes`}
            </div>
            {lanes.map((lane) => {
              const isAudio = lane.id === "audio";
              const list = lane.id === "motion" ? motionElements : lane.id === "media" ? mediaElements : [];
              const laneMap = lane.id === "motion" ? motionLanes.map : mediaLanes.map;
              const rowCount = isAudio ? 1 : Math.max(1, lane.id === "motion" ? motionLanes.count : mediaLanes.count);
              const eye = (hidden: boolean, enabled: boolean, onClick: () => void, label: string) => (
                <button
                  type="button"
                  disabled={!enabled}
                  onClick={onClick}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-line hover:text-ink disabled:opacity-30"
                  aria-label={hidden ? `Afficher ${label}` : `Masquer ${label}`}
                  title={hidden ? `Afficher ${label}` : `Masquer ${label}`}
                >
                  {hidden ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              );
              return (
                <div key={lane.id} className="border-b border-line/50" style={{ height: lane.height }} title={lane.label}>
                  {isAudio ? (
                    <div className="pt-1">
                      {audioTracks.length === 0 ? (
                        <div className={`flex items-center gap-2 ${compact ? "justify-center px-0" : "px-3"}`} style={{ height: AUDIO_ROW }}>
                          <lane.icon className="h-3.5 w-3.5 text-muted/40" aria-hidden="true" />
                          <span className={compact ? "sr-only" : "flex-1 text-[11px] font-medium text-ink/80"}>{lane.label}</span>
                          {eye(false, false, () => undefined, "la musique")}
                        </div>
                      ) : (
                        audioTracks.map((t, row) => {
                          const name = t.key === MAIN_AUDIO_TRACK ? "Musique" : `Piste ${row + 1}`;
                          return (
                            <div key={t.key} className={`flex items-center gap-1 ${compact ? "justify-center px-0" : "px-2"}`} style={{ height: AUDIO_ROW }} title={name}>
                              {row === 0 ? <lane.icon className={`h-3.5 w-3.5 shrink-0 ${t.audio.muted ? "text-muted/40" : "text-muted"}`} aria-hidden="true" /> : <span className="w-3.5 shrink-0" />}
                              <span className={compact ? "sr-only" : `flex-1 truncate text-[11px] font-medium ${t.audio.muted ? "text-ink/40 line-through" : "text-ink/80"}`}>{name}</span>
                              {eye(!!t.audio.muted, !!onToggleAudioMuted, () => onToggleAudioMuted?.(t.key), name.toLowerCase())}
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <>
                      <div style={{ height: lane.id === "motion" ? motionTop - 32 : mediaTop - (32 + motionPx + 12) }} />
                      {Array.from({ length: rowCount }, (_, row) => {
                        const rowEls = list.filter((el) => (laneMap.get(el.id) ?? 0) === row);
                        const rowHidden = rowEls.length > 0 && rowEls.every((el) => el.hidden);
                        return (
                          <div key={row} className={`flex items-center gap-2 ${compact ? "justify-center px-0" : "px-3"}`} style={{ height: LANE_PX }}>
                            {row === 0 ? <lane.icon className="h-3.5 w-3.5 text-muted" aria-hidden="true" /> : <span className="w-3.5" />}
                            <span className={compact ? "sr-only" : "flex-1 text-[11px] font-medium text-ink/80"}>{row === 0 ? lane.label : ""}</span>
                            {eye(rowHidden, rowEls.length > 0 && !!onToggleHidden, () => onToggleHidden?.(rowEls.map((el) => el.id), !rowHidden), `la ligne ${row + 1} (${lane.label})`)}
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Zone temporelle */}
          <div
            className="relative"
            style={{ width: `${width}px` }}
            ref={trackRef}
            onDragOver={onDragOver}
            onDragLeave={() => setDropAt(null)}
            onDrop={onDrop}
          >
            {/* Règle temporelle */}
            <div
              className="relative h-8 cursor-ew-resize touch-none border-b border-line"
              onPointerDown={onPlayheadDown}
              role="slider"
              aria-label="Curseur temporel"
              aria-valuenow={Math.round(time * 100) / 100}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
            >
              {rulerTicks(duration, pxPerSec).map((s) => (
                <span
                  key={`tick-${s}`}
                  className="pointer-events-none absolute top-0 flex h-full items-end whitespace-nowrap pb-1 font-mono text-[9px] text-muted/80"
                  style={{ left: `${s * pxPerSec}px` }}
                >
                  <span className="mr-1 inline-block h-2 w-px bg-line" />
                  {s}s
                </span>
              ))}
            </div>

            {/* Marqueurs de scènes (fond de piste) — clic = curseur */}
            {project.scenes.map((sc, i) => (
              <div
                key={`scene-mark-${sc.id}`}
                className={`absolute border-l-2 border-line ${i === sceneIndex ? "bg-accent/[0.06]" : "hover:bg-white/[0.02]"}`}
                style={{ left: offsets[i] * pxPerSec, width: sc.duration * pxPerSec, top: 36, bottom: 0 }}
                onPointerDown={onEmptyTrackDown}
              >
                <span className="pointer-events-none absolute -left-0 top-1 z-10 rounded-r-full bg-elevated px-2 py-[2px] font-mono text-[9px] text-muted">
                  {sc.name}
                </span>
                {onChangeSceneDuration ? (
                  <span
                    onPointerDown={(e) => onSceneEdgeDown(i, e)}
                    className="group absolute -right-1.5 top-0 bottom-0 z-20 flex w-3 cursor-ew-resize touch-none justify-center"
                    title="Glisser pour changer la durée de la scène"
                    aria-label={`Durée de la scène ${sc.name}`}
                  >
                    <span className="h-full w-0.5 bg-transparent transition-colors group-hover:bg-accent" />
                  </span>
                ) : null}
              </div>
            ))}

            {/* Piste Motion : animations de toutes les scènes */}
            <div className="pointer-events-none absolute" style={{ top: motionTop, height: motionPx, left: 0, right: 0 }}>
              <div className="pointer-events-auto">{motionElements.map((el) => renderBlock(el, motionLanes.map.get(el.id) ?? 0, false))}</div>
              {motionElements.length === 0 ? (
                <span className="absolute top-1/2 -translate-y-1/2 font-mono text-[9px] text-muted/50" style={{ left: sceneOffset * pxPerSec + 10 }}>
                  Glissez un template ici
                </span>
              ) : null}
            </div>

            {/* Piste Médias : images et vidéos de toutes les scènes */}
            <div className="pointer-events-none absolute border-y border-line/30" style={{ top: mediaTop, height: mediaPx, left: 0, right: 0 }}>
              <div className="pointer-events-auto">{mediaElements.map((el) => renderBlock(el, mediaLanes.map.get(el.id) ?? 0, true))}</div>
              {mediaElements.length === 0 ? (
                <span className="absolute top-1/2 -translate-y-1/2 font-mono text-[9px] text-muted/50" style={{ left: sceneOffset * pxPerSec + 10 }}>
                  Images et vidéos : onglet Médias
                </span>
              ) : null}
            </div>

            {/* Pistes audio : la musique puis les pistes en plus, une ligne chacune */}
            <div className="pointer-events-none text-muted/40" style={{ position: "absolute", top: audioTop, height: audioPx, left: 0, right: 0 }}>
              {audioTracks.length === 0 ? (
                <span className="absolute left-2 font-mono text-[9px]" style={{ top: 4 + AUDIO_ROW / 2, transform: "translateY(-50%)" }}>
                  Musique et voix off : onglet Médias
                </span>
              ) : (
                audioTracks.map((t, row) => {
                  const audio = t.audio;
                  const asset = project.media.find((m) => m.id === audio.assetId);
                  const length = audioClipLength(audio, asset?.duration, duration);
                  const words = trackWords[row] ?? [];
                  const isMain = t.key === MAIN_AUDIO_TRACK;
                  const tone = isMain
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-sky-500/40 bg-sky-500/10 text-sky-200";
                  const handle = isMain ? "bg-emerald-400/40 hover:bg-emerald-400/70" : "bg-sky-400/40 hover:bg-sky-400/70";
                  return (
                    <span
                      key={t.key}
                      onPointerDown={(e) => onAudioDown(t.key, "move", e)}
                      className={`pointer-events-auto absolute flex cursor-grab touch-none select-none items-center gap-1.5 overflow-hidden rounded-lg border-2 px-3 text-[10px] font-semibold active:cursor-grabbing ${tone} ${audio.muted ? "opacity-40" : ""}`}
                      style={{ left: audio.start * pxPerSec, width: length * pxPerSec, top: 4 + row * AUDIO_ROW + 2, height: AUDIO_ROW - 8 }}
                      title={`${asset?.name ?? "Audio"} — glisser pour déplacer, bords pour raccourcir`}
                      data-audio-track={t.key}
                    >
                      <span onPointerDown={(e) => onAudioDown(t.key, "trim-start", e)} className={`absolute inset-y-0 left-0 w-2.5 cursor-ew-resize ${handle}`} aria-label="Raccourcir le début" />
                      ♪ <span className="truncate">{asset?.name ?? "Audio"}</span>
                      {/* Mots de la voix off (repères d'aimantation) */}
                      {words.map((w, i) => {
                        const x = (w.t - audio.start) * pxPerSec;
                        const next = words[i + 1];
                        const room = next ? (next.t - w.t) * pxPerSec : 80;
                        return (
                          <span key={i} className="pointer-events-none absolute bottom-0 h-[18px]" style={{ left: x }} data-word>
                            <span className="absolute bottom-0 left-0 h-full w-px bg-current opacity-40" />
                            {room > 22 ? (
                              <span className="absolute bottom-0.5 left-1 truncate font-mono text-[8px] font-normal normal-case opacity-70" style={{ maxWidth: room - 6 }}>
                                {w.w}
                              </span>
                            ) : null}
                          </span>
                        );
                      })}
                      <span onPointerDown={(e) => onAudioDown(t.key, "trim-end", e)} className={`absolute inset-y-0 right-0 w-2.5 cursor-ew-resize ${handle}`} aria-label="Raccourcir la fin" />
                    </span>
                  );
                })
              )}
            </div>

            {/* Ligne guide d'aimantation */}
            {drag?.guide !== null && drag?.guide !== undefined ? (
              <span
                className="pointer-events-none absolute bottom-0 z-30 w-px bg-amber-300"
                style={{ left: (ownerOf(drag.elementId).offset + drag.guide) * pxPerSec, top: 32 }}
                aria-hidden="true"
                data-snap-guide
              />
            ) : null}
            {draggedTooltip}

            {/* Indicateur de dépôt d'un template */}
            {dropAt !== null ? (
              <span className="pointer-events-none absolute bottom-0 z-30 w-0.5 bg-emerald-400" style={{ left: dropAt * pxPerSec, top: 0 }} aria-hidden="true">
                <span className="absolute left-1 top-9 whitespace-nowrap rounded bg-emerald-500 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-black">
                  + {fmt(dropAt)} s
                </span>
              </span>
            ) : null}

            {/* Playhead */}
            {timeStore ? <LiveTime store={timeStore}>{(t) => <Playhead time={t} pxPerSec={pxPerSec} />}</LiveTime> : <Playhead time={time} pxPerSec={pxPerSec} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Calques qui se chevauchent : une ligne par superposition (attribution gloutonne). */
function assignLanes(
  elements: StudioElement[],
  owners: Map<string, { offset: number }>
): { map: Map<string, number>; count: number } {
  // Temps global (début de scène + début de l'élément) : les scènes s'enchaînent sur les mêmes lignes.
  const ends: number[] = [];
  const map = new Map<string, number>();
  for (const el of elements) {
    const start = (owners.get(el.id)?.offset ?? 0) + el.start;
    let lane = ends.findIndex((end) => end <= start + 1e-6);
    if (lane === -1) {
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = start + el.duration;
    map.set(el.id, lane);
  }
  return { map, count: Math.max(1, ends.length) };
}

/** Graduations lisibles quel que soit le zoom. */
function rulerTicks(duration: number, pxPerSec: number): number[] {
  const step = pxPerSec >= 48 ? 1 : pxPerSec >= 28 ? 2 : 5;
  const ticks: number[] = [];
  for (let s = 0; s <= Math.ceil(duration) + 1; s += step) ticks.push(s);
  return ticks;
}

function fmt(v: number): string {
  return v.toFixed(2).replace(".", ",");
}

function Playhead({ time, pxPerSec }: { time: number; pxPerSec: number }) {
  return (
    <span className="pointer-events-none absolute bottom-0 z-30 w-[2px] bg-accent" style={{ left: time * pxPerSec, top: 0 }} aria-hidden="true">
      <span className="absolute -left-[4px] -top-[2px] h-2.5 w-2.5 rotate-45 bg-accent" />
    </span>
  );
}
