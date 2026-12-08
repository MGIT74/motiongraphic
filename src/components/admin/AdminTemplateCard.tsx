"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { FRAME_SECONDS } from "@/lib/studio/project-model";
import type { AnimationConfig, ComponentKey } from "@/types/animation";
import ControlledAnimation from "@/components/studio/ControlledAnimation";
import { useInView } from "@/components/studio/use-in-view";

/** Carte de template de l'admin : aperçu (animé au survol), titre, badges, infos, actions. */
export function AdminTemplateCard({
  thumb,
  title,
  badges,
  description,
  meta,
  actions,
  dataId,
}: {
  thumb: (playing: boolean) => ReactNode;
  title: string;
  badges?: ReactNode;
  description?: string;
  meta?: string;
  actions?: ReactNode;
  dataId?: string;
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <li
      className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface/60"
      data-admin-template={dataId}
      onMouseEnter={() => setPlaying(true)}
      onMouseLeave={() => setPlaying(false)}
      onFocus={() => setPlaying(true)}
      onBlur={() => setPlaying(false)}
    >
      {thumb(playing)}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 truncate font-semibold text-ink">{title}</p>
          {badges}
        </div>
        {description ? <p className="mt-1 line-clamp-2 text-xs text-muted">{description}</p> : null}
        {meta ? <p className="mt-1 truncate font-mono text-[11px] text-muted">{meta}</p> : null}
        {actions ? <div className="mt-auto flex flex-wrap gap-2 pt-3">{actions}</div> : null}
      </div>
    </li>
  );
}

/** Temps d'aperçu : image fixe au repos, boucle pendant le survol. */
export function useLoopTime(duration: number, playing: boolean) {
  const rest = Math.round(duration * 0.55 * 30) / 30;
  const [time, setTime] = useState(rest);
  const raf = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) {
      const id = requestAnimationFrame(() => setTime(rest));
      return () => cancelAnimationFrame(id);
    }
    const t0 = performance.now();
    const loop = (now: number) => {
      const t = ((now - t0) / 1000) % (duration + 0.6);
      setTime(Math.min(t, duration - FRAME_SECONDS));
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [playing, duration, rest]);
  return time;
}

/** Aperçu d'un template (composant intégré ou template enregistré) par le moteur du Studio. */
export function AdminTemplateThumb({ templateKey, config, playing, zoom = 1.2 }: { templateKey: string; config: AnimationConfig; playing: boolean; zoom?: number }) {
  const D = Math.max(0.5, config.duration || 4);
  const time = useLoopTime(D, playing);
  const [viewRef, inView] = useInView<HTMLSpanElement>();
  return (
    <span ref={viewRef} className="relative block aspect-video w-full overflow-hidden bg-black" style={{ containerType: "size" }} aria-hidden="true">
      {inView || playing ? (
        <span className="pointer-events-none absolute inset-0 block" style={{ transform: `scale(${zoom})` }}>
          <ControlledAnimation templateKey={templateKey as ComponentKey} config={config} localTime={time} elementDuration={D} timing="fit" preview />
        </span>
      ) : null}
      {playing ? null : (
        <span className="absolute bottom-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white/80">▶ survol</span>
      )}
    </span>
  );
}
