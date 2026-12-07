"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { fontCss } from "@/lib/brand/fonts";
import { getFontFaces } from "@/lib/brand/font-faces";

/**
 * Runtime de bac à sable déterministe pour les templates « code ».
 *
 * CONTRAT (starter code + docs/template-lab-studio-pipeline.md) :
 *   window.__MGS_TIMELINE__ = {
 *     duration: <secondes>,
 *     outAt?:   <secondes>,                 // début de sortie (timing fit/hold)
 *     renderAt: function (time, params) {}  // rendu DÉTERMINISTE
 *   }
 *
 * - Le Studio est MAÎTRE DU TEMPS : SEEK(t) → l'iframe rend puis répond
 *   FRAME_READY(t, seq). Lecture = SEEKing image par image (aucune boucle).
 * - Sécurité : iframe sandbox="allow-scripts" + CSP via attribut `csp`
 *   (réseau/stockage/canvas cross-origin interdits), origine opaque,
 *   session identifiée, messages hostiles ignorés + comptés, quotas.
 */

/* ------------------------------------------------------------------ */
/* Acks partagés (le rendu MP4 attend ces promesses)                   */
/* ------------------------------------------------------------------ */

/** Promesses d'attente des FRAME_READY — consommées par /render (RenderStage). */
export const pendingCodeWaits = new Set<Promise<void>>();

/* Instant demandé / instant réellement dessiné par chaque cadre du rendu.
 * Le rendu (aperçu, MP4) ne capture qu'une fois CHAQUE cadre à jour : un calque
 * qui vient d'apparaître (scène suivante) doit d'abord charger puis dessiner
 * l'instant exact, pas sa première image. */
const frameInstants = new Map<string, { want: number; got: number | null }>();
export function sandboxFramesSettled(): boolean {
  for (const f of frameInstants.values()) {
    if (f.got === null || Math.abs(f.got - f.want) > 1e-4) return false;
  }
  return true;
}
export function unsettledSandboxFrames(): string[] {
  return Array.from(frameInstants.entries())
    .filter(([, f]) => f.got === null || Math.abs(f.got - f.want) > 1e-4)
    .map(([id, f]) => `${id} (demandé ${f.want.toFixed(3)} s, dessiné ${f.got === null ? "rien" : f.got.toFixed(3) + " s"})`);
}

/** Frames dégradées (timeout / renderAt en échec) : /render/Studio refusent
 * d'encoder du dégradé silencieusement — journalisé + consommé par le moteur. */
export interface DegradedFrameInfo {
  sessionId: string;
  seq: number;
  reason: "timeout" | "render-at-failed" | "unmount" | "load-timeout";
}
export const degradedFrames: DegradedFrameInfo[] = [];

/** Consomme le journal (le moteur d'export le vide après lecture). */
export function drainDegradedFrames(): DegradedFrameInfo[] {
  const drained = [...degradedFrames];
  degradedFrames.length = 0;
  return drained;
}

/** seekNow courant par session (module, hors refs React) : SET_PARAMS ack ->
 * SEEK défilé sans détenir une fonction de rendu périmée. */
const SEEK_NOW_BY_SESSION = new Map<string, (t: number, degraded?: boolean) => void>();

/** Dernière signature de paramètres ENVOYÉE par session (module) : les
 * changements de params post-ready déclenchent SET_PARAMS (un seul vol). */
const SENT_PARAMS_SIG_BY_SESSION = new Map<string, string>();
function enqueueSeekForSession(sessionId: string, t: number): () => void {
  return () => {
    SEEK_NOW_BY_SESSION.get(sessionId)?.(t);
  };
}

// Quotas : iframes sandboxées simultanées (timeline vs vignettes/aperçus).
const MAX_SANDBOX_FRAMES = 8;
const MAX_SANDBOX_PREVIEWS = 4;
let activeSandboxFrames = 0;
let activeSandboxPreviews = 0;
function sandboxQuotaExceeded(preview: boolean): boolean {
  return preview ? activeSandboxPreviews >= MAX_SANDBOX_PREVIEWS : activeSandboxFrames >= MAX_SANDBOX_FRAMES;
}

/* ------------------------------------------------------------------ */
/* Métriques exposées côté hôte (tests sécurité/déterminisme)          */
/* ------------------------------------------------------------------ */

export interface SandboxHostMetrics {
  received: number;
  ignored: number;
  frames: number;
  degraded: number;
  errors: number;
}

const METRICS_KEY = "__MGS_HOST_METRICS__";
export function metricsFor(sessionId: string): SandboxHostMetrics {
  const holder = window as unknown as Record<string, Record<string, SandboxHostMetrics>>;
  holder[METRICS_KEY] ??= {};
  holder[METRICS_KEY][sessionId] ??= { received: 0, ignored: 0, frames: 0, degraded: 0, errors: 0 };
  return holder[METRICS_KEY][sessionId];
}

/* ------------------------------------------------------------------ */
/* Document sandboxé (protocole v2)                                    */
/* ------------------------------------------------------------------ */

import {
  buildSandboxDocumentV2,
  SANDBOX_CSP_FALLBACK_HEADER,
  type SandboxParams,
} from "@/lib/templates/sandbox-runtime";
export { SANDBOX_CSP_FALLBACK_HEADER };
export { buildSandboxDocumentV2 };
export type { SandboxParams };
export { SANDBOX_CSP_FALLBACK_HEADER as SANDBOX_CSP };

/** Prelude (sans balise script : l'hôte l'emballl lui-même). */
// Neutralisation au calquage : Chrome ignore l'attribut csp des iframes
// (spec retirée) -> le prelude remplace les fonctions réseau/eval avant tout
// code utilisateur (Propriétés non réinscriptibles). Les accès via <img>/<script>
// injectés sont interceptés dans document.createElement.

/* ------------------------------------------------------------------ */
/* Hôte de l'iframe (Studio, rendu MP4, vignettes, fiches publiques)   */
/* ------------------------------------------------------------------ */

interface PendingSeek {
  resolve: (frameT?: number | null) => void;
  timer?: ReturnType<typeof setTimeout>;
  t?: number;
}

/** Id de charge par document (l'initialisation ne re-courra pas aux pings). */
const lastLoadIdBySession = new Map<string, string>();

export default function SandboxTimelineFrame({
  code,
  sourceTemplate,
  params: rawParams,
  time,
  compatible = true,
  preview = false,
  hideOverlay = false,
  onSession,
  onIncompatible,
  onFrame,
  backgroundColor = "transparent",
  light = false,
}: {
  /** Lecture en cours dans le Studio : images sans mesure des boîtes (plus légères). */
  light?: boolean;
  /** Mode ROUTE (défaut studio/fiches/rendu) : code servi par /sandbox/<id>
   * avec CSP par EN-TÊTE (Chromium ignore l'attribut csp des iframes). */
  sourceTemplate?: { templateId: string; version?: number };
  /** Mode srcdoc brut : UNIQUEMENT l'aperçu live de l'éditeur (code en cours
   * de saisie). L'origine reste opaque + calquage ; la CSP n'est pas
   * applicable au srcdoc (documenté). */
  code?: string;
  params: SandboxParams;
  /** Temps moteur (déjà converti par timelineTimeFor) — SEEK à chaque changement. */
  time: number;
  /** Contrat présent dans le code (calculé par les capacités). */
  compatible?: boolean;
  /** Vignette/apercu : quota distinct (léger). */
  preview?: boolean;
  /** Rendu MP4 : pas d'overlay incompatible (sinon capturé dans la vidéo). */
  hideOverlay?: boolean;
  /** Ack rendu : résolu à chaque FRAME_READY (ou timeout dégradé) ;
   * `t` = l'instant réellement rendu (null pour un ack set_params). */
  onFrame?: (info: { seq: number; degraded: boolean; t: number | null }) => void;
  /** Signale une incompatibilité détectée au runtime (badge éditeur). */
  onIncompatible?: (reason: string | null) => void;
  /** Session établie (tests : métriques par session). */
  onSession?: (sessionId: string) => void;
  backgroundColor?: string;
}) {
  /* ------------------------------------------------------------------ */
  /* Réfs : session, acks, ordonnancement SET_PARAMS -> SEEK             */
  /* ------------------------------------------------------------------ */

  // Session UNIQUE par instance (aucun cross-talk ; route : ?s=<session>).
  // Police de marque : le template reçoit `fontCss` (font-family) ; les @font-face partent
  // séparément en data: (message mgsi:font) car l'iframe n'a pas accès au réseau.
  const fontId = typeof rawParams.fontFamily === "string" ? rawParams.fontFamily : undefined;
  const css = fontCss(fontId);
  const params = useMemo<SandboxParams>(() => (css ? { ...rawParams, fontCss: css } : rawParams), [rawParams, css]);
  const invalidFrame = !code && !sourceTemplate;
  const sessionUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const sessionId = `sbx-${sessionUid}`;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const seqRef = useRef(0);
  const pendingRef = useRef<Map<number, PendingSeek>>(new Map());
  const currentTimeRef = useRef(0);
  const paramsSettledRef = useRef(true);
  const queuedSeekRef = useRef<number | null>(null);
  const lastParamsSeqRef = useRef<number | null>(null);
  const lastParamsSentRef = useRef<SandboxParams | null>(null);
  const [runtimeIncompatible, setRuntimeIncompatible] = useState(false);
  const [quotaReached, setQuotaReached] = useState(() => sandboxQuotaExceeded(Boolean(preview)));
  const [doc, setDoc] = useState(() =>
    code ? buildSandboxDocumentV2(code, sessionId, params) : ""
  );

  // Callbacks parents (stabilisés : assignation en effet, jamais en rendu).
  const onIncompatibleRef = useRef(onIncompatible);
  const onFrameRef = useRef(onFrame);
  const sendParamsRef = useRef<(params: SandboxParams) => void>(() => {});
  const onSessionRef = useRef(onSession);
  const paramsRef = useRef<SandboxParams>(params);
  // Suivi de l'instant demandé (rendu uniquement : les vignettes ne comptent pas).
  useEffect(() => {
    if (preview) return;
    // Cadre qui ne dessinera jamais (code invalide, quota, contrat manquant) : non suivi
    // (ces cas sont déjà signalés et bloquent l'export par ailleurs).
    if (invalidFrame || quotaReached || runtimeIncompatible) {
      frameInstants.delete(sessionId);
      return;
    }
    const entry = frameInstants.get(sessionId) ?? { want: time, got: null };
    entry.want = time;
    frameInstants.set(sessionId, entry);
  }, [time, sessionId, preview, invalidFrame, quotaReached, runtimeIncompatible]);
  useEffect(() => {
    if (preview) return;
    return () => {
      frameInstants.delete(sessionId);
    };
  }, [sessionId, preview]);
  useEffect(() => {
    currentTimeRef.current = time;
    paramsRef.current = params;
    onIncompatibleRef.current = onIncompatible;
    onFrameRef.current = onFrame;
    onSessionRef.current = onSession;
  });

  const isRouteMode = Boolean(sourceTemplate);
  const sandboxSrc = isRouteMode
    ? `/sandbox/${encodeURIComponent(sourceTemplate?.templateId ?? "")}?s=${encodeURIComponent(sessionId)}${
        sourceTemplate?.version ? `&v=${sourceTemplate.version}` : ""
      }`
    : null;

  /** Expose la session (métriques par session pour les tests). */
  useEffect(() => {
    onSessionRef.current?.(sessionId);
  }, [sessionId]);

  /** Enfile le SEEK (le DERNIER demandé gagne) — module map, pas de ref. */
  const flushQueuedSeek = useCallback(() => {
    if (!paramsSettledRef.current) return;
    const queued = queuedSeekRef.current;
    if (queued === null) return;
    queuedSeekRef.current = null;
    enqueueSeekForSession(sessionId, queued)();
  }, [sessionId]);

  /* SEEK + ACK : envoi + promesse partagée + journal des échecs. */
  const seekNow = useCallback(
    (t: number, fromIncompatible = runtimeIncompatible, lightFrame = false) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      if (fromIncompatible) return; // jamais de faux ACK
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const pending: PendingSeek = { resolve: () => {}, t };
      pendingRef.current.set(seq, pending);
      const wait = new Promise<void>((resolve) => {
        pending.resolve = () => resolve();
      });
      pending.timer = setTimeout(() => {
        pendingRef.current.delete(seq);
        pending.resolve();
        onFrameRef.current?.({ seq, degraded: true, t: null });
        degradedFrames.push({ sessionId, seq, reason: "timeout" });
        if (degradedFrames.length > 200) degradedFrames.splice(0, degradedFrames.length - 200);
      }, 2500);
      const wrapped = wait.finally(() => pendingCodeWaits.delete(wrapped));
      pendingCodeWaits.add(wrapped);
      win.postMessage(lightFrame ? { type: "mgsi:seek", session: sessionId, t, id: seq, light: true } : { type: "mgsi:seek", session: sessionId, t, id: seq }, "*");
    },
    [sessionId, runtimeIncompatible]
  );
  // Enregistrement du seekNow courant (nettoyé au démontage / changement).
  useEffect(() => {
    SEEK_NOW_BY_SESSION.set(sessionId, seekNow);
    return () => {
      if (SEEK_NOW_BY_SESSION.get(sessionId) === seekNow) SEEK_NOW_BY_SESSION.delete(sessionId);
    };
  }, [sessionId, seekNow]);

  /* Redimensionnement du cadre (échelle du calque dans le Studio) : le template calcule sa
   * mise en page depuis la taille de sa fenêtre ; sans nouveau rendu il resterait rogné. */
  useEffect(() => {
    const el = iframeRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let first = true;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!paramsSettledRef.current) {
          queuedSeekRef.current = currentTimeRef.current;
          return;
        }
        seekNow(currentTimeRef.current);
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [seekNow, doc, sessionId]);

  /* Changement de PARAMÈTRES après le chargement : SET_PARAMS (un seul en
   * vol ; son acquittement débloque le SEEK éventuellement en file). */
  useEffect(() => {
    const docLoaded = lastLoadIdBySession.has(sessionId);
    const sentSig = SENT_PARAMS_SIG_BY_SESSION.get(sessionId);
    const sig = JSON.stringify(params);
    if (!docLoaded || sentSig === sig || !paramsSettledRef.current) return;
    sendParamsRef.current(paramsRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(params), sessionId]);

  /* SET_PARAMS + ACK : l'acquittement débloque les SEEK en file ; l'attente
   * d'acquittement vit dans pendingCodeWaits -> le rendu MP4 ne peut PAS
   * capturer une image rendue avec d'anciens paramètres. */
  const sendParamsNow = useCallback(
    (nextParams: SandboxParams) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      paramsSettledRef.current = false;
      const pending: PendingSeek = { resolve: () => {} };
      /** ACK set_params (porte l'image rendue à t) : le queued SEEK ne part
       * que s'il demande un instant DIFFÉRENT de celui déjà rendu. */
      const settle = new Promise<void>((resolve) => {
        pending.resolve = (frameT) => {
          paramsSettledRef.current = true;
          const queued = queuedSeekRef.current;
          if (queued !== null) {
            queuedSeekRef.current = null;
            if (frameT === null || frameT === undefined || Math.abs(queued - frameT) > 1e-6) {
              seekNow(queued);
            }
          }
          // Des paramètres plus récents sont arrivés pendant l'envoi (glisser, curseur) :
          // on envoie la dernière version, jamais une valeur intermédiaire.
          const latest = JSON.stringify(paramsRef.current);
          if (SENT_PARAMS_SIG_BY_SESSION.get(sessionId) !== latest) sendParamsRef.current(paramsRef.current);
          resolve();
        };
      });
      pending.timer = setTimeout(() => {
        paramsSettledRef.current = true;
        degradedFrames.push({ sessionId, seq, reason: "timeout" });
        if (degradedFrames.length > 200) degradedFrames.splice(0, degradedFrames.length - 200);
        pending.resolve(undefined);
      }, 2500);
      const wrapped = settle.finally(() => pendingCodeWaits.delete(wrapped));
      pendingCodeWaits.add(wrapped);
      SENT_PARAMS_SIG_BY_SESSION.set(sessionId, JSON.stringify(nextParams));
      win.postMessage({ type: "mgsi:set_params", session: sessionId, params: nextParams, id: seq }, "*");
    },
    [sessionId, seekNow]
  );
  useEffect(() => {
    sendParamsRef.current = sendParamsNow;
  }, [sendParamsNow]);

  const sendFontRef = useRef<() => void>(() => {});
  useEffect(() => {
    sendFontRef.current = () => {
      if (!fontId) return;
      void getFontFaces(fontId).then(({ css: faces, families }) => {
        const win = iframeRef.current?.contentWindow;
        if (win && faces) win.postMessage({ type: "mgsi:font", session: sessionId, css: faces, families }, "*");
      });
    };
    sendFontRef.current();
  }, [fontId, sessionId]);

  /* Reconstruction srcdoc : seulement quand le CODE change. Les paramètres
   * (texte, couleurs, placement des parties…) partent par SET_PARAMS vers le
   * document déjà chargé : pas de rechargement, donc pas d'image vide pendant
   * qu'on règle un curseur ou qu'on fait glisser un élément. */
  const docKey = keyOf(code ?? `route:${sourceTemplate?.templateId}:${sourceTemplate?.version ?? ""}`, sessionId);
  const [lastDocKey, setLastDocKey] = useState(docKey);
  if (lastDocKey !== docKey && !isRouteMode) {
    setLastDocKey(docKey);
    setDoc(buildSandboxDocumentV2(code ?? "", sessionId, params));
    setRuntimeIncompatible(false);
  }

  /* Quota (suivi au rendu : le canvas re-rend à chaque instant). */
  if (sandboxQuotaExceeded(Boolean(preview)) !== quotaReached) {
    setQuotaReached(!quotaReached);
  }

  /* ------------------------------------------------------ */
  /* Effets : session/acks, ping, temps                     */
  /* ------------------------------------------------------ */

  /* Libération des acks au démontage (sans blocage du rendu MP4). */
  const isPreview = Boolean(preview);

  /* Chargement : tant que le document n'a pas rendu sa première image, le rendu
   * (aperçu MCP, export MP4) attend. Sans cela, un calque qui apparaît dans une
   * scène plus loin est capturé avant d'avoir dessiné quoi que ce soit. */
  const loadWaitRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (isPreview || invalidFrame) return;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((resolve) => {
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      loadWaitRef.current = done;
      timer = setTimeout(() => {
        // Jamais de blocage : au-delà, l'image est signalée dégradée (le rendu MP4 refuse de l'encoder).
        degradedFrames.push({ sessionId, seq: 0, reason: "load-timeout" });
        done();
      }, 6000);
    });
    const wrapped = wait.finally(() => pendingCodeWaits.delete(wrapped));
    pendingCodeWaits.add(wrapped);
    return () => {
      loadWaitRef.current?.();
      loadWaitRef.current = null;
    };
  }, [sessionId, isPreview, invalidFrame, doc, sandboxSrc]);
  useEffect(() => {
    const pendingMap = pendingRef.current;
    return () => {
      if (isPreview) activeSandboxPreviews -= 1;
      else activeSandboxFrames -= 1;
      pendingMap.forEach((pending) => {
        if (pending.timer) clearTimeout(pending.timer);
        pending.resolve();
        onFrameRef.current?.({ seq: 0, degraded: true, t: null });
        degradedFrames.push({ sessionId, seq: 0, reason: "unmount" });
        if (degradedFrames.length > 200) degradedFrames.splice(0, degradedFrames.length - 200);
      });
      pendingMap.clear();
      lastLoadIdBySession.delete(sessionId);
    };
  }, [sessionId, isPreview]);

  /* Ping/pong + messages (session stricte, formes validées). */
  useEffect(() => {
    const pingTimer = setInterval(() => {
      if (runtimeIncompatible) {
        clearInterval(pingTimer);
        return;
      }
      const win = iframeRef.current?.contentWindow;
      if (win) win.postMessage({ type: "mgsi:ping", session: sessionId }, "*");
    }, 500);
    const stopPing = setTimeout(() => clearInterval(pingTimer), 12000);

    const onMessage = (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      const data = event.data as
        | {
            type?: string;
            session?: unknown;
            seq?: number;
            t?: number;
            degraded?: boolean;
            light?: boolean;
            bbox?: unknown;
            parts?: unknown;
            mode?: string;
            code?: string;
            message?: string;
            metrics?: SandboxHostMetrics;
          }
        | null;
      if (!data || typeof data.type !== "string") return;
      if (data.session !== sessionId) return;

      recordMetrics(metricsFor(sessionId), data.metrics ?? null);
      if (data.type === "mgsi:ready") {
        // Pong du MÊME document (même loadId) : PAS de réinitialisation ;
        // mais si le SET_PARAMS partait avant l'écoute du sandbox (doc en
        // chargement), le pong REJOUE le même seq (pas de nouvelle promesse).
        const loadId = (data as { loadId?: string }).loadId ?? "";
        const seenLoadId = lastLoadIdBySession.get(sessionId);
        if (seenLoadId && seenLoadId === loadId) {
          const win = iframeRef.current?.contentWindow;
          if (!win) return;
          // SET_PARAMS non encore acquitté : re-jeu du même seq.
          if (!paramsSettledRef.current && lastParamsSeqRef.current !== null && lastParamsSentRef.current) {
            win.postMessage(
              { type: "mgsi:set_params", session: sessionId, params: lastParamsSentRef.current, id: lastParamsSeqRef.current },
              "*"
            );
          }
          // SEEK non acquitté : re-jeu du même seq (perte possible pendant le
          // chargement du document ; la promesse/son timer ne changent pas).
          const outstanding = Array.from(pendingRef.current.entries());
          if (outstanding.length > 0) {
            const [seqOutstanding, pendingOutstanding] = outstanding[outstanding.length - 1];
            if (seqOutstanding !== lastParamsSeqRef.current) {
              // Re-jeu à l'instant COURANT (pas celui de la demande perdue) : sinon le calque
              // reste figé sur une image ancienne si plus aucun SEEK ne suit (scrub terminé).
              const now = currentTimeRef.current;
              pendingOutstanding.t = now;
              win.postMessage({ type: "mgsi:seek", session: sessionId, t: now, id: seqOutstanding }, "*");
            }
          }
          return;
        }
        if (loadId) lastLoadIdBySession.set(sessionId, loadId);
        sendFontRef.current();

        const incompatible = data.mode === "free" || !compatible;
        setRuntimeIncompatible(incompatible);
        onIncompatibleRef.current?.(
          incompatible ? "Contrat __MGS_TIMELINE__ / renderAt(time) manquant ou non déterministe." : null
        );
        if (incompatible) return;
        // Route : SET_PARAMS d'abord (les paramètres inline ne sont pas dans
        // le document servi) ; le premier SEEK part au flush.
        if (isRouteMode) {
          queuedSeekRef.current = queuedSeekRef.current ?? currentTimeRef.current;
          sendParamsRef.current(paramsRef.current);
          return;
        } else {
          // srcdoc : params inline -> SEEK direct au temps courant.
          queuedSeekRef.current = currentTimeRef.current;
          flushQueuedSeek();
        }
        return;
      }
      if (data.type === "mgsi:font_ready") {
        // Police chargée dans l'iframe : on re-rend avec les paramètres courants (ack complet + bbox).
        if (paramsSettledRef.current) sendParamsRef.current(paramsRef.current);
        return;
      }
      if (data.type === "mgsi:error") {
        if (data.code === "CONTRACT_MISSING") setRuntimeIncompatible(true);
        else {
          degradedFrames.push({ sessionId, seq: Number(data.seq) || 0, reason: "render-at-failed" });
          if (degradedFrames.length > 200) degradedFrames.splice(0, degradedFrames.length - 200);
        }
        if (onIncompatibleRef.current)
          onIncompatibleRef.current?.(
            data.code === "CONTRACT_MISSING"
              ? "Contrat __MGS_TIMELINE__ / renderAt(time) manquant."
              : `renderAt en échec : ${data.message ?? "erreur"}`
          );
        return;
      }
      if (data.type === "mgsi:frame" && typeof data.seq === "number") {
        // Première image rendue (après le SEEK du chargement) : le rendu peut capturer.
        // (Le SEEK qui suit éventuellement s'inscrit dans pendingCodeWaits pendant ce même message.)
        loadWaitRef.current?.();
        // Boîte du contenu (sélection sur le canvas) : fractions du cadre, validées avant usage.
        const bb = data.bbox as { l?: unknown; t?: unknown; r?: unknown; b?: unknown } | null | undefined;
        const iframeEl = iframeRef.current;
        // Image « légère » (lecture) : boîtes inchangées, remesurées à l'arrêt.
        if (iframeEl && !data.light) {
          if (bb && [bb.l, bb.t, bb.r, bb.b].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) {
            const next = `${bb.l},${bb.t},${bb.r},${bb.b}`;
            if (iframeEl.getAttribute("data-content-box") !== next) {
              iframeEl.setAttribute("data-content-box", next);
              // Le canvas re-mesure sa boîte de sélection (elle suit le texte sans à-coup).
              iframeEl.dispatchEvent(new CustomEvent("mg-content-box", { bubbles: true }));
            }
          } else {
            iframeEl.removeAttribute("data-content-box");
          }
          // Parties éditables (animations sur mesure) : boîtes validées, gardées en attribut pour le canvas.
          const parts = Array.isArray(data.parts)
            ? (data.parts as unknown[])
                .slice(0, 40)
                .filter((p): p is { k: string; l: number; t: number; r: number; b: number } => {
                  const o = p as Record<string, unknown>;
                  return typeof o?.k === "string" && /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(o.k) && [o.l, o.t, o.r, o.b].every((v) => typeof v === "number" && Number.isFinite(v) && v > -2 && v < 3);
                })
                .map((p) => [p.k, +p.l.toFixed(4), +p.t.toFixed(4), +p.r.toFixed(4), +p.b.toFixed(4)].join(","))
                .join(";")
            : "";
          if ((iframeEl.getAttribute("data-parts") ?? "") !== parts) {
            if (parts) iframeEl.setAttribute("data-parts", parts);
            else iframeEl.removeAttribute("data-parts");
            iframeEl.dispatchEvent(new CustomEvent("mg-content-box", { bubbles: true }));
          }
        }
        const pending = pendingRef.current.get(data.seq);
        if (!pending) return;
        // Image dessinée pour l'instant envoyé avec ce SEEK (pas pour un SET_PARAMS).
        if (pending.t !== undefined && !data.degraded) {
          const entry = frameInstants.get(sessionId);
          if (entry) entry.got = pending.t;
        }
        pendingRef.current.delete(data.seq);
        if (pending.timer) clearTimeout(pending.timer);
        pending.resolve();
        onFrameRef.current?.({
          seq: data.seq,
          degraded: Boolean(data.degraded) || data.t === null,
          t: data.t === null || data.t === undefined ? null : Number(data.t),
        });
        return;
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(pingTimer);
      clearTimeout(stopPing);
    };
  }, [sessionId, compatible, runtimeIncompatible, isRouteMode, flushQueuedSeek]);

  /* Chaque changement d'instant (lecture, scrub, export) -> SEEK —
   * mis en file si un SET_PARAMS attend son acquittement. */
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || quotaReached || runtimeIncompatible) return;
    if (!paramsSettledRef.current) {
      queuedSeekRef.current = time;
      return;
    }
    seekNow(time, runtimeIncompatible, light);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, doc, sessionId, quotaReached, runtimeIncompatible, seekNow]);

  /* Fin de lecture : une image complète pour remesurer les boîtes (sélection, parties). */
  useEffect(() => {
    if (light) return;
    const win = iframeRef.current?.contentWindow;
    if (!win || quotaReached || runtimeIncompatible || !paramsSettledRef.current) return;
    seekNow(currentTimeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [light]);

  if (invalidFrame) {
    return (
      <div
        className="absolute inset-0 flex items-center justify-center bg-black px-4 text-center text-[11px] leading-relaxed text-muted"
      >
        Aucun code ni template sandbox fourni.
      </div>
    );
  }
  if (quotaReached) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-black/80 px-4 text-center text-[10px] uppercase tracking-wider text-muted">
        Quota d&apos;aperçus sandboxés atteint
      </div>
    );
  }

  return (
    <div className="absolute inset-0" style={{ background: backgroundColor }}>
      <iframe
        ref={iframeRef}
        sandbox="allow-scripts"
        className="absolute inset-0 h-full w-full border-0"
        // L'app est en color-scheme: dark alors que le document du template est « normal » : sans cela,
        // le navigateur peint un fond blanc opaque derrière l'iframe (templates jamais transparents).
        style={{ colorScheme: "normal" }}
        src={sandboxSrc ?? undefined}
        srcDoc={sandboxSrc ? undefined : doc}
        tabIndex={-1}
        aria-hidden="true"
      />
      {runtimeIncompatible && !hideOverlay ? (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/80 px-6 text-center text-[11px] leading-relaxed text-amber-300">
          Non pilotable par la timeline : contrat renderAt(time) manquant ou non déterministe.
        </span>
      ) : null}
    </div>
  );
}

/** Clé du document : empreinte du code complet (pas seulement sa longueur) + session. */
function keyOf(code: string, sessionId: string): string {
  let h = 5381;
  for (let i = 0; i < code.length; i++) h = ((h << 5) + h + code.charCodeAt(i)) | 0;
  return `${code.length}:${h >>> 0}:${sessionId}`;
}

/** Fusion des métriques sandbox -> hôte (module, hors composant). */
function recordMetrics(local: SandboxHostMetrics, data: SandboxHostMetrics | null): void {
  if (!data) return;
  local.received = data.received;
  local.ignored = data.ignored;
  local.errors = data.errors;
  local.degraded = data.degraded;
}

