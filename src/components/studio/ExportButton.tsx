"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, Film, Loader2, RotateCcw } from "lucide-react";
import { friendlyError } from "@/lib/studio/errors";
import { exportLimitMessage, exportTooLong, normalizeExportOptions, type ExportOptions } from "@/lib/render/limits";
import { useToasts } from "./Toasts";

type ExportState =
  | { kind: "idle" }
  | { kind: "running"; renderId: string; progress: number }
  | { kind: "done"; url: string }
  | { kind: "error"; message: string };

const OPTIONS_KEY = "mgsi:export:options";

function loadOptions(): ExportOptions {
  try {
    return normalizeExportOptions(JSON.parse(localStorage.getItem(OPTIONS_KEY) || "{}"));
  } catch {
    return normalizeExportOptions({});
  }
}

/** Choix de qualité de l'export : résolution (1080p / 4K) et fluidité (30 / 60 i/s). */
function ExportOptionsMenu({ options, onChange }: { options: ExportOptions; onChange: (o: ExportOptions) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const seg = (active: boolean, disabled = false) =>
    `flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
      disabled ? "cursor-not-allowed text-muted/40" : active ? "bg-accent text-white" : "cursor-pointer text-muted hover:text-ink"
    }`;
  const label = `${options.resolution === "4k" ? "4K" : "1080p"} · ${options.fps}`;
  return (
    <span ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-line px-2.5 text-[11px] font-medium text-muted transition-colors hover:text-ink"
        aria-label={`Qualité de l'export : ${label} images par seconde`}
        aria-expanded={open}
      >
        {label}
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {open ? (
        <span className="absolute right-0 top-11 z-50 flex w-56 flex-col gap-3 rounded-xl border border-line bg-elevated p-3 shadow-2xl">
          <span className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Résolution</span>
            <span className="flex gap-1 rounded-lg bg-ink/5 p-0.5">
              <button type="button" className={seg(options.resolution === "1080p")} onClick={() => onChange({ ...options, resolution: "1080p" })}>
                1080p
              </button>
              <button
                type="button"
                className={seg(options.resolution === "4k", options.fps === 60)}
                disabled={options.fps === 60}
                title={options.fps === 60 ? "La 4K se fait en 30 i/s" : undefined}
                onClick={() => onChange({ ...options, resolution: "4k" })}
              >
                4K
              </button>
            </span>
          </span>
          <span className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Fluidité</span>
            <span className="flex gap-1 rounded-lg bg-ink/5 p-0.5">
              <button type="button" className={seg(options.fps === 30)} onClick={() => onChange({ ...options, fps: 30 })}>
                30 i/s
              </button>
              <button
                type="button"
                className={seg(options.fps === 60, options.resolution === "4k")}
                disabled={options.resolution === "4k"}
                title={options.resolution === "4k" ? "Le 60 i/s se fait en 1080p" : undefined}
                onClick={() => onChange({ ...options, fps: 60 })}
              >
                60 i/s
              </button>
            </span>
          </span>
          <span className="text-[10px] leading-snug text-muted">
            4K : texte plus net sur grand écran. 60 i/s : mouvements plus fluides. Les deux allongent un peu l&apos;export.
          </span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * Export MP4 depuis le Studio : enregistre le projet dans le cloud, lance le
 * rendu serveur, affiche la progression puis le lien de téléchargement.
 */
export default function ExportButton({
  projectId,
  beforeExport,
  duration,
  compact = false,
}: {
  projectId: string;
  /** Durée du projet (s) : l'export est refusé au-delà de 2 minutes. */
  duration?: number;
  /** Sauvegarde cloud préalable (le rendu lit la version enregistrée). */
  beforeExport: () => Promise<boolean>;
  compact?: boolean;
}) {
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const [options, setOptionsState] = useState<ExportOptions>(() => normalizeExportOptions({}));
  useEffect(() => {
    // Préférence enregistrée dans ce navigateur (lue après le montage : pas d'écart SSR).
    const saved = loadOptions();
    requestAnimationFrame(() => setOptionsState(saved));
  }, []);
  const setOptions = (o: ExportOptions) => {
    const next = normalizeExportOptions(o);
    setOptionsState(next);
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(next));
    } catch {
      // Stockage indisponible : le choix vaut pour cette session.
    }
  };
  const toasts = useToasts();
  const fail = (message: string) => {
    setState({ kind: "error", message });
    toasts.error(message, "export", () => void start());
  };
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const tooLong = duration !== undefined && exportTooLong(duration);
  const start = async () => {
    if (duration !== undefined && exportTooLong(duration)) {
      fail(exportLimitMessage(duration));
      return;
    }
    setState({ kind: "running", renderId: "", progress: 0 });
    if (!(await beforeExport())) {
      fail("Connectez-vous : l'export nécessite la sauvegarde cloud.");
      return;
    }
    let res: Response;
    try {
      res = await fetch("/api/studio/render", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ project_id: projectId, fps: options.fps, resolution: options.resolution }),
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { render_id?: string; error?: string };
    if (!res.ok || !body.render_id) {
      fail(body.error ?? `Erreur ${res.status}`);
      return;
    }
    const renderId = body.render_id;
    setState({ kind: "running", renderId, progress: 0 });
    timer.current = setInterval(async () => {
      const r = await fetch(`/api/studio/render/${renderId}`).catch(() => null);
      const s = (await r?.json().catch(() => null)) as { status?: string; progress?: number; url?: string | null; error?: string | null } | null;
      if (!s) return;
      if (s.status === "done" && s.url) {
        if (timer.current) clearInterval(timer.current);
        const url = s.url;
        setState({ kind: "done", url });
        toasts.success("Votre vidéo est prête", "Le MP4 est disponible pendant 7 jours.", {
          label: "Télécharger",
          run: () => {
            window.location.href = url;
          },
        });
      } else if (s.status === "error") {
        if (timer.current) clearInterval(timer.current);
        fail(s.error ?? "Erreur de rendu.");
      } else {
        setState({ kind: "running", renderId, progress: s.progress ?? 0 });
      }
    }, 1500);
  };

  const base =
    "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors";

  if (state.kind === "running") {
    return (
      <span className={`${base} cursor-default border-accent/40 text-accent`} aria-live="polite">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        {state.renderId ? (compact ? `${state.progress} %` : `Rendu ${state.progress} %`) : compact ? "…" : "Préparation…"}
      </span>
    );
  }
  if (state.kind === "done") {
    return (
      <span className="inline-flex items-center gap-1">
        <a href={state.url} className={`${base} border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20`} download>
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> {compact ? "MP4" : "Télécharger le MP4"}
        </a>
        <button type="button" onClick={() => setState({ kind: "idle" })} className={`${base} border-line text-muted hover:text-ink`} aria-label="Nouvel export">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      {state.kind === "error" && !compact ? (
        <span className="max-w-56 truncate text-[11px] text-red-300" title={state.message}>
          {friendlyError(state.message, "export").title}
        </span>
      ) : null}
      {compact ? null : <ExportOptionsMenu options={options} onChange={setOptions} />}
      <button
        type="button"
        onClick={() => void start()}
        className={`${base} border-line ${tooLong ? "text-muted" : "text-ink hover:border-accent/50"}`}
        aria-label="Exporter MP4"
        title={tooLong ? "Export limité à 2 minutes pour l'instant" : undefined}
      >
        <Film className="h-3.5 w-3.5" aria-hidden="true" /> {compact ? <span className="sr-only">Exporter MP4</span> : "Exporter MP4"}
      </button>
    </span>
  );
}
