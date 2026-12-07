"use client";

import { useContext, useState } from "react";
import { ChevronDown, ChevronUp, Copy, GripVertical, ImageIcon, Plus, Trash2, X } from "lucide-react";
import { CUSTOM_ICONS } from "@/lib/studio/custom-icons";
import { itemDisplayLabel, newItemId, type CustomField, type ListItem } from "@/lib/studio/custom-animation";
import type { MediaAsset } from "@/lib/studio/project-model";
import { MediaRuntimeContext } from "./MediaLayer";

/** Aperçu d'une icône intégrée. */
export function IconGlyph({ name, className = "h-4 w-4" }: { name: string; className?: string }) {
  const icon = CUSTOM_ICONS[name];
  if (!icon) return null;
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon.svg }} />;
}

/** Choix d'une icône parmi la bibliothèque intégrée. */
export function IconPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-line bg-background px-2.5 text-left text-xs text-ink hover:border-accent/50"
      >
        <span className="grid h-6 w-6 place-items-center rounded-md bg-ink/10 text-ink"><IconGlyph name={value} /></span>
        <span className="flex-1">{CUSTOM_ICONS[value]?.label ?? "Choisir une icône"}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open ? (
        <div className="grid grid-cols-5 gap-1 rounded-lg border border-line bg-background p-1.5" role="listbox" aria-label={label}>
          {Object.entries(CUSTOM_ICONS).map(([key, icon]) => (
            <button
              key={key}
              type="button"
              role="option"
              aria-selected={key === value}
              title={icon.label}
              onClick={() => {
                onChange(key);
                setOpen(false);
              }}
              className={`grid h-9 cursor-pointer place-items-center rounded-md ${key === value ? "bg-accent text-white" : "text-ink hover:bg-elevated"}`}
            >
              <IconGlyph name={key} className="h-[18px] w-[18px]" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Choix d'une image de la bibliothèque du projet (onglet Médias). */
export function ImagePicker({ label, value, media, onChange }: { label: string; value: string; media: MediaAsset[]; onChange: (v: string) => void }) {
  const runtime = useContext(MediaRuntimeContext);
  const [open, setOpen] = useState(false);
  const images = media.filter((m) => m.kind === "image");
  const current = value.startsWith("media:") ? images.find((m) => m.id === value.slice(6)) : undefined;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</span>
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-line bg-background px-2 text-left text-xs text-ink hover:border-accent/50"
        >
          {current && runtime.urls[current.id] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={runtime.urls[current.id]} alt="" className="h-6 w-6 rounded object-cover" />
          ) : (
            <ImageIcon className="h-4 w-4 text-muted" aria-hidden="true" />
          )}
          <span className="truncate">{current ? current.name : "Aucune image (icône)"}</span>
        </button>
        {current ? (
          <button type="button" onClick={() => onChange("")} className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg border border-line text-muted hover:text-ink" aria-label="Retirer l'image">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open ? (
        images.length ? (
          <div className="grid grid-cols-4 gap-1 rounded-lg border border-line bg-background p-1.5">
            {images.map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.name}
                onClick={() => {
                  onChange(`media:${m.id}`);
                  setOpen(false);
                }}
                className={`aspect-square cursor-pointer overflow-hidden rounded-md border ${current?.id === m.id ? "border-accent" : "border-line hover:border-accent/50"}`}
              >
                {runtime.urls[m.id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={runtime.urls[m.id]} alt={m.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="text-[9px] text-muted">{m.name}</span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-line p-2.5 text-[11px] leading-relaxed text-muted">
            Aucune image dans ce projet : importez-en une dans l&apos;onglet <b>Médias</b> (à gauche), puis choisissez-la ici.
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * Liste d'éléments (notifications, étapes, logos…) : ajouter, dupliquer, supprimer,
 * réordonner (glisser ou flèches), et modifier les sous-réglages de chaque élément.
 */
export function ListEditor({
  field,
  items,
  onChange,
  renderField,
  focusId,
}: {
  field: CustomField;
  items: ListItem[];
  onChange: (items: ListItem[]) => void;
  renderField: (sub: CustomField, value: string | number | undefined, set: (v: string | number) => void, keyPrefix: string) => React.ReactNode;
  /** Élément à ouvrir (sélectionné sur la scène). */
  focusId?: string | null;
}) {
  const [openId, setOpenId] = useState<string | null>(focusId ?? null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const shown = focusId ?? openId;
  const max = field.maxItems ?? 20;
  const name = field.itemLabel ?? "Élément";

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    onChange(next);
  };
  const add = (copyOf?: ListItem, at?: number) => {
    if (items.length >= max) return;
    const base = copyOf ?? items[items.length - 1] ?? ({ _id: "" } as ListItem);
    const item = { ...base, _id: newItemId(items.map((i) => i._id)) } as ListItem;
    const next = [...items];
    next.splice(at ?? items.length, 0, item);
    onChange(next);
    setOpenId(item._id);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">{field.label} · {items.length}</span>
      </div>
      {items.map((item, i) => {
        const open = shown === item._id;
        return (
          <div
            key={item._id}
            onDragOver={(e) => dragFrom !== null && e.preventDefault()}
            onDrop={() => {
              if (dragFrom !== null) move(dragFrom, i);
              setDragFrom(null);
            }}
            className={`rounded-lg border ${open ? "border-accent/60 bg-background" : "border-line"} ${dragFrom === i ? "opacity-50" : ""}`}
          >
            <div className="flex items-center gap-1 px-1.5 py-1">
              <span draggable onDragStart={() => setDragFrom(i)} onDragEnd={() => setDragFrom(null)} className="cursor-grab p-0.5 text-muted" title="Glisser pour réordonner">
                <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <button type="button" onClick={() => setOpenId(open ? null : item._id)} aria-expanded={open} className="min-w-0 flex-1 cursor-pointer truncate py-1 text-left text-xs font-medium text-ink">
                <span className="mr-1.5 text-muted">{i + 1}.</span>
                {itemDisplayLabel(field, item, i)}
              </button>
              <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} className="cursor-pointer rounded p-1 text-muted hover:text-ink disabled:opacity-30" aria-label="Monter"><ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
              <button type="button" onClick={() => move(i, i + 1)} disabled={i === items.length - 1} className="cursor-pointer rounded p-1 text-muted hover:text-ink disabled:opacity-30" aria-label="Descendre"><ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
              <button type="button" onClick={() => add(item, i + 1)} disabled={items.length >= max} className="cursor-pointer rounded p-1 text-muted hover:text-ink disabled:opacity-30" aria-label={`Dupliquer « ${itemDisplayLabel(field, item, i)} »`}><Copy className="h-3.5 w-3.5" aria-hidden="true" /></button>
              <button type="button" onClick={() => onChange(items.filter((x) => x._id !== item._id))} disabled={items.length <= 1} className="cursor-pointer rounded p-1 text-muted hover:text-red-400 disabled:opacity-30" aria-label={`Supprimer « ${itemDisplayLabel(field, item, i)} »`}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
            </div>
            {open ? (
              <div className="flex flex-col gap-2 border-t border-line/60 p-2">
                {(field.fields ?? []).map((sub) =>
                  renderField(sub, item[sub.key], (v) => onChange(items.map((x) => (x._id === item._id ? ({ ...x, [sub.key]: v } as ListItem) : x))), `${field.key}-${item._id}`)
                )}
              </div>
            ) : null}
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => add()}
        disabled={items.length >= max}
        className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-accent/50 text-[11px] font-semibold text-accent hover:bg-accent/10 disabled:opacity-40"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Ajouter : {name.toLowerCase()}
      </button>
    </div>
  );
}
