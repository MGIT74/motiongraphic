"use client";

import { useContext, useEffect, useMemo, useState } from "react";
import type { AnimationConfig } from "@/types/animation";
import { autoParams, expandParts, type CustomAnimation } from "@/lib/studio/custom-animation";
import { MediaRuntimeContext, pendingMediaWaits } from "./MediaLayer";

/**
 * Images des réglages « image » : le bac à sable n'accepte que des images data: (CSP),
 * donc chaque image de la bibliothèque est réduite (512 px max) et convertie une fois.
 */
const dataUrls = new Map<string, string>();
const loading = new Map<string, Promise<string | null>>();

function toDataUrl(id: string, url: string): Promise<string | null> {
  const known = dataUrls.get(id);
  if (known) return Promise.resolve(known);
  const running = loading.get(id);
  if (running) return running;
  const p = (async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const bitmap = await createImageBitmap(await res.blob());
      const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/png");
      dataUrls.set(id, data);
      return data;
    } catch {
      return null;
    } finally {
      loading.delete(id);
    }
  })();
  loading.set(id, p);
  // Rendu MP4 : la capture attend que l'image soit prête.
  const wrapped = p.then(() => undefined).finally(() => pendingMediaWaits.delete(wrapped));
  pendingMediaWaits.add(wrapped);
  return p;
}

/** Ids des images référencées par les réglages (y compris dans les listes). */
function imageIds(fields: AnimationConfig["fields"]): string[] {
  const out: string[] = [];
  const visit = (v: unknown) => {
    if (typeof v === "string" && v.startsWith("media:")) out.push(v.slice(6));
  };
  for (const v of Object.values(fields ?? {})) {
    if (Array.isArray(v)) v.forEach((item) => Object.values(item).forEach(visit));
    else visit(v);
  }
  return out;
}

function resolveImages(fields: AnimationConfig["fields"], urls: Map<string, string>): AnimationConfig["fields"] {
  if (!fields) return fields;
  const map = (v: unknown) => (typeof v === "string" && v.startsWith("media:") ? (urls.get(v.slice(6)) ?? "") : v);
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.map((item) => Object.fromEntries(Object.entries(item).map(([ik, iv]) => [ik, map(iv)]))) : map(v),
    ])
  ) as AnimationConfig["fields"];
}

/**
 * Paramètres envoyés à une animation sur mesure : réglages (images converties en data:)
 * et minutage effectif de la liste (`params.auto` : lead, step, count, duration, outAt).
 */
export function useCustomParams(config: AnimationConfig, custom: CustomAnimation | undefined): AnimationConfig {
  const runtime = useContext(MediaRuntimeContext);
  const ids = useMemo(() => (custom ? imageIds(config.fields) : []), [custom, config.fields]);
  const [, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    for (const id of ids) {
      const url = runtime.urls[id];
      if (!url || dataUrls.has(id)) continue;
      void toDataUrl(id, url).then(() => alive && bump((n) => n + 1));
    }
    return () => {
      alive = false;
    };
  }, [ids, runtime.urls]);

  return useMemo(() => {
    if (!custom) return config;
    const auto = autoParams(custom, config.fields);
    const fields = ids.length ? resolveImages(config.fields, dataUrls) : config.fields;
    // Calque dégroupé : il n'affiche que sa partie ; le calque de la 1re partie garde aussi
    // le décor commun (fond…), pour qu'aucun calque ne recouvre ceux du dessous.
    const group = custom.group ? { part: custom.group.part, base: expandParts(custom, config.fields)[0]?.key === custom.group.part } : null;
    return { ...config, fields, ...(auto ? { auto } : {}), ...(group ? { group } : {}) } as AnimationConfig;
    // dataUrls change hors React : `bump` force le recalcul.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, custom, ids, runtime.urls, dataUrls.size]);
}
