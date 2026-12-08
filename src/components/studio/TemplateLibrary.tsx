"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { GripVertical } from "lucide-react";
import type { StudioProject } from "@/lib/studio/project-model";
import { brandedConfig, FRAME_SECONDS, makeDefaultConfig } from "@/lib/studio/project-model";

const presetBaseConfig = (duration: number) => ({ ...makeDefaultConfig(), duration });
import { isNumbersOnly, STUDIO_CATEGORIES, STUDIO_TEMPLATES, type CustomStudioTemplateMeta, type StudioTemplateMeta } from "@/lib/studio/template-registry";
import type { ComponentKey } from "@/types/animation";
import ControlledAnimation from "./ControlledAnimation";
import { useInView } from "./use-in-view";
import { CUSTOM_PRESETS, PRESET_PREFIX, presetAnimation, type CustomPreset } from "@/lib/studio/custom-presets";
import { CUSTOM_CODE_KEY } from "@/lib/studio/custom-animation";

/** Type MIME du glisser-déposer d'un template (bibliothèque → timeline / aperçu). */
export const TEMPLATE_DRAG_TYPE = "application/x-mgsi-template";

/**
 * Bibliothèque de templates en vignettes : image représentative au repos,
 * animation en boucle au survol (ou au focus clavier). Clic = ajout à la suite
 * dans la scène ; glisser = placement précis sur la timeline ou l'aperçu.
 */
export default function TemplateLibrary({
  project,
  onAddElement,
}: {
  project: StudioProject;
  onAddElement: (templateKey: string) => void;
}) {
  const hiddenPresets = useHiddenPresets();
  return (
    <div className="flex flex-col gap-4">
      <p className="px-1 text-[11px] leading-relaxed text-muted">
        <span className="lg:hidden">Touchez un template pour l&apos;ajouter à la scène, à la suite des autres éléments.</span>
        <span className="hidden lg:inline">
          Survolez pour voir l&apos;animation. Cliquez pour l&apos;ajouter à la suite, ou glissez-la sur la timeline ou l&apos;aperçu.
        </span>
      </p>
      {presetCategories(hiddenPresets).map((cat) => (
        <div key={cat.id}>
          <p className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{cat.label}</p>
          <div className="grid grid-cols-2 gap-2">
            {cat.presets.map((preset) => (
              <PresetCard key={preset.id} preset={preset} project={project} onAdd={() => onAddElement(PRESET_PREFIX + preset.id)} />
            ))}
          </div>
        </div>
      ))}
      {STUDIO_CATEGORIES.map((category) => {
        // Bibliothèque d'ajout : SEULEMENT les templates pilotables par la
        // timeline (contrat renderAt / builder GSAP). Les non-pilotables
        // restent diagnosables dans le Template Lab (admin) — jamais perdus.
        const templates = Object.entries(STUDIO_TEMPLATES).filter(
          ([, t]) => {
            const custom = t as Partial<CustomStudioTemplateMeta>;
            if (custom.timeDriven === false) return false;
            return t.studioCategory === category.id;
          }
        );
        if (templates.length === 0) return null;
        return (
          <div key={category.id}>
            <p className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{category.label}</p>
            <div className="grid grid-cols-2 gap-2">
              {templates.map(([key, template]) => (
                <TemplateCard key={key} templateKey={key} template={template} project={project} onAdd={() => onAddElement(key)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Templates sur mesure dépubliés depuis l'admin (réglages du site). */
export function useHiddenPresets(): string[] | null {
  const [hidden, setHidden] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/site-settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { hidden_presets?: unknown }) => alive && setHidden(Array.isArray(j.hidden_presets) ? j.hidden_presets.filter((x): x is string => typeof x === "string") : []))
      .catch(() => alive && setHidden([]));
    return () => {
      alive = false;
    };
  }, []);
  return hidden;
}

function presetCategories(hidden: string[] | null) {
  const cats: { id: string; label: string; presets: CustomPreset[] }[] = [];
  // Liste non encore chargée : rien n'apparaît (pas d'éclair d'un template dépublié).
  if (hidden === null) return cats;
  for (const p of CUSTOM_PRESETS) {
    if (hidden.includes(p.id)) continue;
    const c = cats.find((x) => x.id === p.category.id);
    if (c) c.presets.push(p);
    else cats.push({ ...p.category, presets: [p] });
  }
  return cats;
}

/** Vignette d'un template « animation sur mesure » : réglages, listes et sons compris. */
function PresetCard({ preset, project, onAdd }: { preset: CustomPreset; project: StudioProject; onAdd: () => void }) {
  const [active, setActive] = useState(false);
  const ready = presetAnimation(preset);
  if (!ready) return null;
  const key = PRESET_PREFIX + preset.id;
  const D = ready.duration;
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData(TEMPLATE_DRAG_TYPE, key);
    e.dataTransfer.setData("text/plain", preset.name);
    e.dataTransfer.effectAllowed = "copy";
    setActive(false);
  };
  return (
    <button
      type="button"
      draggable
      onDragStart={onDragStart}
      onClick={onAdd}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      title={preset.description}
      className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-line bg-background/60 text-left transition-colors hover:border-accent/60 focus-visible:border-accent focus-visible:outline-none"
      aria-label={`Ajouter ${preset.name} (${D} s)`}
      data-template-card={key}
    >
      <PresetThumb preset={preset} brand={project.brand} playing={active} />
      <span className="flex items-center gap-1 px-2 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink">{preset.name}</span>
        <span className="shrink-0 font-mono text-[9px] text-muted">{Math.round(D * 10) / 10}s</span>
        <GripVertical className="h-3 w-3 shrink-0 text-muted/50 group-hover:text-muted" aria-hidden="true" />
      </span>
    </button>
  );
}

export function PresetThumb({ preset, brand, playing }: { preset: CustomPreset; brand?: StudioProject["brand"]; playing: boolean }) {
  const ready = presetAnimation(preset);
  const D = ready?.duration ?? 3;
  const restTime = Math.round(D * 0.6 * 30) / 30;
  const [viewRef, inView] = useInView<HTMLSpanElement>();
  const [time, setTime] = useState(restTime);
  const raf = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) {
      const id = requestAnimationFrame(() => setTime(restTime));
      return () => cancelAnimationFrame(id);
    }
    const t0 = performance.now();
    const loop = (now: number) => {
      const t = ((now - t0) / 1000) % (D + 0.6);
      setTime(Math.min(t, D - FRAME_SECONDS));
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [playing, D, restTime]);
  if (!ready) return null;
  const config = { ...brandedConfig({ ...presetBaseConfig(D) }, "text", brand), backgroundColor: "transparent", fields: ready.values, ...(preset.speed ? { speed: preset.speed } : {}) };
  return (
    <span ref={viewRef} className="relative block aspect-video w-full overflow-hidden bg-black" style={{ containerType: "size" }} aria-hidden="true">
      {inView || playing ? (
        <span className="pointer-events-none absolute inset-0 block">
          <ControlledAnimation templateKey={CUSTOM_CODE_KEY as ComponentKey} config={config} localTime={time} elementDuration={D} timing="fit" custom={ready.custom} preview />
        </span>
      ) : null}
    </span>
  );
}

function TemplateCard({
  templateKey,
  template,
  project,
  onAdd,
}: {
  templateKey: string;
  template: StudioTemplateMeta;
  project: StudioProject;
  onAdd: () => void;
}) {
  const [active, setActive] = useState(false);
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData(TEMPLATE_DRAG_TYPE, templateKey);
    e.dataTransfer.setData("text/plain", template.name);
    e.dataTransfer.effectAllowed = "copy";
    setActive(false);
  };
  const custom = template as StudioTemplateMeta & Partial<CustomStudioTemplateMeta>;
    const notDrivable = custom.timeDriven === false;
    const reason = custom.incompatibility?.[0];
    return (
      <button
        type="button"
        draggable={!notDrivable}
        onDragStart={onDragStart}
        onClick={onAdd}
        title={notDrivable ? reason : undefined}
        onMouseEnter={() => setActive(true)}
        onMouseLeave={() => setActive(false)}
        onFocus={() => setActive(true)}
        onBlur={() => setActive(false)}
        disabled={notDrivable}
        className={`group flex flex-col overflow-hidden rounded-xl border bg-background/60 text-left transition-colors ${
          notDrivable
            ? "cursor-not-allowed border-line opacity-70"
            : "cursor-pointer border-line hover:border-accent/60 focus-visible:border-accent focus-visible:outline-none"
        }`}
        aria-label={
          notDrivable
            ? `Non pilotable : ${template.name} — ${reason ?? "contrat déterministe manquant"}`
            : `Ajouter ${template.name} (${template.timelineDuration} s)`
        }
        data-template-card={templateKey}
      >
        <TemplateThumb templateKey={templateKey} template={template} project={project} playing={active} />
        <span className="flex items-center gap-1 px-2 py-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink">{template.name}</span>
          {notDrivable ? (
            <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-[1px] text-[8px] font-semibold uppercase tracking-wider text-amber-300">
              non pilotable
            </span>
          ) : isNumbersOnly(templateKey) ? (
            <span className="shrink-0 rounded-full bg-accent/15 px-1.5 py-[1px] font-mono text-[8px] font-semibold text-accent" title="Effet pour les chiffres">123</span>
          ) : custom.exportCompatible === false ? (
            <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-[1px] text-[8px] text-amber-300">MP4 ✗</span>
          ) : null}
          <span className="shrink-0 font-mono text-[9px] text-muted">{template.timelineDuration}s</span>
          <GripVertical className="h-3 w-3 shrink-0 text-muted/50 group-hover:text-muted" aria-hidden="true" />
        </span>
      </button>
    );
}

/**
 * Vignette : le moteur du Studio (ControlledAnimation) à un instant fixe,
 * ou piloté en boucle par requestAnimationFrame pendant le survol.
 */
function TemplateThumb({
  templateKey,
  template,
  project,
  playing,
}: {
  templateKey: string;
  template: StudioTemplateMeta;
  project: StudioProject;
  playing: boolean;
}) {
  const D = template.timelineDuration;
  const restTime = Math.round(D * 0.55 * 30) / 30;
  const [viewRef, inView] = useInView<HTMLSpanElement>();
  const [time, setTime] = useState(restTime);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    if (!playing) {
      // Retour à l'image de repos quand le survol se termine (après la fin de la boucle rAF).
      const id = requestAnimationFrame(() => setTime(restTime));
      return () => cancelAnimationFrame(id);
    }
    const t0 = performance.now();
    const loop = (now: number) => {
      // Boucle : l'animation complète, puis une courte pause sur la dernière image.
      const t = ((now - t0) / 1000) % (D + 0.6);
      setTime(Math.min(t, D - FRAME_SECONDS));
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [playing, D, restTime]);

  const config = brandedConfig({ ...template.defaultConfig }, template.elementKind, project.brand);
  return (
    <span ref={viewRef} className="relative block aspect-video w-full overflow-hidden bg-black" style={{ containerType: "size" }} aria-hidden="true">
      {inView || playing ? (
      <span className="pointer-events-none absolute inset-0 block" style={{ transform: `scale(${template.elementKind === "text" || template.elementKind === "logo" ? 1.9 : 1.2})` }}>
        <ControlledAnimation
          templateKey={templateKey as ComponentKey}
          config={config}
          localTime={time}
          elementDuration={D}
          timing="fit"
          preview
        />
      </span>
      ) : null}
      {playing ? null : (
        <span className="absolute bottom-1 right-1 rounded-full bg-black/55 px-1.5 py-[1px] text-[8px] font-semibold uppercase tracking-wider text-white/80 opacity-0 transition-opacity group-hover:opacity-100">
          ▶
        </span>
      )}
    </span>
  );
}
