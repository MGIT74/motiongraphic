"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { sceneIndexAtTime, type StudioProject } from "./project-model";

/**
 * Temps de lecture « en direct », hors de l'état React de l'app : pendant la lecture,
 * seuls les composants abonnés (scène, tête de lecture, timecode, sons) se redessinent,
 * pas la timeline, les panneaux ni le reste de l'interface.
 */
export interface TimeStore {
  get: () => number;
  subscribe: (fn: () => void) => () => void;
}

function createTimeStore() {
  let t = 0;
  const subs = new Set<() => void>();
  return {
    get: () => t,
    set: (next: number) => {
      if (next === t) return;
      t = next;
      subs.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

/** Temps en direct (se met à jour à chaque image de la lecture). */
export function useLiveTime(store: TimeStore): number {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Rend `children(t)` avec le temps en direct : seul ce sous-arbre suit la lecture. */
export function LiveTime({ store, children }: { store: TimeStore; children: (t: number) => ReactNode }) {
  return children(useLiveTime(store));
}

/**
 * Horloge du Studio : temps global continu piloté par rAF.
 * - lecture : avance en temps réel (fps du projet), s'arrête à la fin ;
 * - pause : fige ; seek : navigation instantanée (scrub) ;
 * - frame-accurate : positions arrondies au 1/fps.
 * `time` (état React) ne change qu'à l'arrêt, au seek ou au changement de scène ;
 * `store` porte le temps image par image.
 */
export function useStudioClock(project: StudioProject) {
  const [store] = useState(createTimeStore);
  const [time, setTime] = useState(0);
  const [playing, setPlayingState] = useState(false);
  const [sceneIdx, setSceneIdx] = useState(0);

  const duration = project.scenes.reduce((acc, s) => acc + s.duration, 0);
  const fps = project.fps || 30;
  const projectRef = useRef(project);
  useEffect(() => {
    projectRef.current = project;
  }, [project]);

  const commit = useCallback(
    (t: number) => {
      store.set(t);
      setTime(t);
      setSceneIdx(sceneIndexAtTime(projectRef.current, t));
    },
    [store]
  );

  const setPlaying = useCallback(
    (p: boolean) => {
      setPlayingState(p);
      // À l'arrêt, l'interface (panneaux, timeline) reprend le temps exact de la tête.
      if (!p) commit(store.get());
    },
    [commit, store]
  );

  useEffect(() => {
    if (!playing) return;

    let last: number | null = null;
    // Reprend là où se trouve le curseur ; recommence au début si on est à la fin.
    let current = store.get() >= duration - 1 / fps ? 0 : store.get();
    let scene = sceneIndexAtTime(projectRef.current, current);

    let rafId = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.25);
      last = now;
      current += dt;
      if (current >= duration) {
        commit(duration);
        setPlayingState(false);
        return;
      }
      store.set(Math.round(current * fps) / fps);
      // La scène courante (titre, panneau de gauche) ne change que rarement.
      const s = sceneIndexAtTime(projectRef.current, current);
      if (s !== scene) {
        scene = s;
        setSceneIdx(s);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    // Annule la DERNIÈRE frame programmée (pas seulement la première),
    // sinon la boucle continue d'avancer le temps après la pause.
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [playing, duration, fps, store, commit]);

  const seek = useCallback(
    (t: number) => {
      setPlayingState(false);
      commit(Math.max(0, Math.min(duration, Math.round(t * fps) / fps)));
    },
    [commit, duration, fps]
  );

  return {
    /** Temps de l'interface (figé pendant la lecture). */
    time,
    /** Temps en direct, image par image. */
    store: store as TimeStore,
    playing,
    duration,
    sceneIndex: playing ? sceneIdx : sceneIndexAtTime(project, time),
    setPlaying,
    seek,
  };
}
