"use client";

import { useEffect, useRef } from "react";
import { sfxPath, type SfxEvent } from "@/lib/studio/sfx";

/**
 * Sons des animations (une notification = un « ding ») joués quand la tête de lecture
 * franchit leur instant. Web Audio : déclenchement sans latence, plusieurs sons à la fois.
 */
export default function SfxPlayer({ events, time, playing, volume = 0.9 }: { events: SfxEvent[]; time: number; playing: boolean; volume?: number }) {
  const ctxRef = useRef<AudioContext | null>(null);
  const buffers = useRef(new Map<string, AudioBuffer | Promise<AudioBuffer | null>>());
  const last = useRef<number | null>(null);

  const ensure = () => {
    if (!ctxRef.current) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      ctxRef.current = new Ctx();
    }
    return ctxRef.current;
  };

  const load = (sound: string) => {
    const ctx = ensure();
    if (!ctx) return;
    if (buffers.current.has(sound)) return;
    const p = fetch(sfxPath(sound as SfxEvent["sound"]))
      .then((r) => r.arrayBuffer())
      .then((b) => ctx.decodeAudioData(b))
      .then((buf) => {
        buffers.current.set(sound, buf);
        return buf;
      })
      .catch(() => null);
    buffers.current.set(sound, p);
  };

  // Préchargement des sons utilisés.
  useEffect(() => {
    if (!events.length) return;
    for (const s of new Set(events.map((e) => e.sound))) load(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  useEffect(() => {
    const prev = last.current;
    last.current = time;
    if (!playing || prev === null) return;
    const dt = time - prev;
    // Saut (déplacement de la tête, boucle) : on ne rejoue pas ce qui a été sauté.
    if (dt <= 0 || dt > 0.5) return;
    const ctx = ensure();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    for (const e of events) {
      if (e.t <= prev || e.t > time) continue;
      const buf = buffers.current.get(e.sound);
      if (!(buf instanceof AudioBuffer)) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      src.connect(gain).connect(ctx.destination);
      src.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing]);

  useEffect(() => () => void ctxRef.current?.close().catch(() => undefined), []);
  return null;
}
