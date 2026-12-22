"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@/app/studio-fonts.css";
import type { BrandKit, MediaAsset, ProjectAudio, ProjectFormat, SceneTransition, StudioElement } from "@/lib/studio/project-model";
import type { StudioProject } from "@/lib/studio/project-model";
import {
  addMediaAsset,
  appendElement,
  duplicateElement,
  duplicateProject,
  duplicateScene,
  FRAME_SECONDS,
  applyBrand,
  brandedConfig,
  insertMediaElement,
  makeMediaElement,
  setAudioTrack,
  addAudioTrack,
  projectAudioTracks,
  formatOf,
  moveElementLayer,
  setProjectFormat,
  updateScene,
  makeDefaultProject,
  makeElement,
  makeScene,
  removeElement,
  regroupCustomElements,
  ungroupCustomElement,
  setGroupLinked,
  customLayerToTemplate,
  customLayerFxSource,
  linkedSiblings,
  replaceElementTemplate,
  roundToFrame,
  sceneIndexAtTime,
  sceneOffsets,
  updateElement,
} from "@/lib/studio/project-model";
import { getStudioTemplate, registerCustomStudioTemplates } from "@/lib/studio/template-registry";
import { deleteProject as deleteLocalProject, loadLatestOrDefault, loadProject as loadLocalProject, saveProject } from "@/lib/studio/persistence";
import {
  deleteCloudProject,
  fetchCloudVersion,
  loadCloudProject,
  loadLatestCloudProject,
  saveProjectToCloud,
  type CloudProject,
  type CloudSaveState as CloudStateKind,
} from "@/lib/studio/projects-supabase";
import { useProjectHistory } from "@/lib/studio/history";
import { LiveTime, useStudioClock } from "@/lib/studio/clock";
import StudioTopBar from "./StudioTopBar";
import StudioLeftPanel, { type LeftPanelTab } from "./StudioLeftPanel";
import StudioCanvas from "./StudioCanvas";
import StudioRightPanel, { CompatibleStyles } from "./StudioRightPanel";
import FxDrawer from "./FxDrawer";
import type { TextEditState } from "@/lib/studio/text-edit";
import StudioTimeline from "./StudioTimeline";
import ExportButton from "./ExportButton";
import ProjectsMenu from "./ProjectsMenu";
import { MOBILE_TABS, MobileNav, MobileSheet, useCompactStudio, type MobileSheetId } from "./MobileSheet";
import { ToastProvider, useToasts } from "./Toasts";
import AudioTrack from "./AudioTrack";
import SfxPlayer from "./SfxPlayer";
import { isPresetKey, makePresetElement } from "@/lib/studio/custom-presets";
import { projectSfxEvents } from "@/lib/studio/sfx";
import { MediaRuntimeContext } from "./MediaLayer";

/**
 * MotionGraphic Studio V1 Bêta — orchestrateur.
 *
 * Phase 1 (fondations) + remplacement instantané (Phase 2) :
 * - projet versionné (scènes, éléments, configs) ;
 * - canvas animé piloté par la timeline (lecture/pause/scrub) ;
 * - sélection d'éléments + propriétés texte/couleurs/position/durée ;
 * - remplacement du template par un style compatible (texte/couleurs
 *   conservés) avec Annuler ;
 * - sauvegarde automatique locale (Supabase en Phase 3).
 */
function computeSelection(
  project: StudioProject,
  selectedElementId: string | null
): { element: StudioElement; scene: StudioProject["scenes"][number]; sceneIndex: number } | null {
  if (!selectedElementId) return null;
  for (let i = 0; i < project.scenes.length; i += 1) {
    const scene = project.scenes[i];
    const element = scene.elements.find((el) => el.id === selectedElementId);
    if (element) return { element, scene, sceneIndex: i };
  }
  return null;
}

export default function StudioApp(props: StudioAppProps) {
  return (
    <ToastProvider>
      <StudioAppInner {...props} />
    </ToastProvider>
  );
}

type StudioAppProps = {
  /** Templates personnalisés PUBLIÉS (serveur) — bibliothèque commune + timeline. */
  customTemplates?: {
    id: string;
    slug: string;
    name: string;
    category: string;
    sourceKind: string;
    componentKey?: string;
    elementKind: string;
    defaultConfig: import("@/types/animation").AnimationConfig;
    numbersOnly?: boolean;
  }[];
};

function StudioAppInner({ customTemplates = [] }: StudioAppProps) {
  // Initial DÉTERMINISTE : le rendu serveur et le premier rendu client sont
  // identiques ; le contenu réel (localStorage/nuage) est restauré après
  // l'hydratation via `reset`.
  const [initial] = useState(() => makeDefaultProject(undefined, { deterministic: true }));
  const { project, canUndo, canRedo, commit, undo, redo, reset } = useProjectHistory(initial);
  const clock = useStudioClock(project);


  // Enregistre les templates custom PUBLIÉS dans le registre runtime
  // (une fois par liste) puis force un re-rendu : la bibliothèque lit le
  // registre module (muté) — le signal la resynchronise même au repos.
  const registeredRef = useRef<string>("");
  const [templatesVersion, bumpTemplatesVersion] = useState(0);
  useEffect(() => {
    if (!customTemplates.length) return;
    const signature = customTemplates.map((t) => t.slug).join("|");
    if (registeredRef.current === signature) return;
    registeredRef.current = signature;
    registerCustomStudioTemplates(customTemplates);
    bumpTemplatesVersion((v) => v + 1);
  }, [customTemplates]);

  const toasts = useToasts();
  const toastsRef = useRef(toasts);
  useEffect(() => {
    toastsRef.current = toasts;
  }, [toasts]);
  // La version des templates (bumpé à l'enregistrement) force le re-rendu
  // des panneaux qui lisent le registre module.
  void templatesVersion;
  const cloudErrorShownRef = useRef(false);
  const saveNowRef = useRef<(target: StudioProject) => Promise<void>>(async () => {});

  const [selectedElementId, setSelectedElementIdState] = useState<string | null>(null);
  // Copie synchrone : le canvas sélectionne un élément puis une de ses parties dans le même clic.
  const selectedElementIdRef = useRef<string | null>(null);
  const setSelectedElementId = useCallback((id: string | null) => {
    selectedElementIdRef.current = id;
    setSelectedElementIdState(id);
  }, []);
  // Disposition mobile (< 1024 px) : panneaux en bas, ouverts depuis la barre d'onglets.
  const compact = useCompactStudio();
  const [sheet, setSheet] = useState<MobileSheetId | null>(null);
  const [fxOpen, setFxOpen] = useState(false);
  // Texte édité sur la scène (double-clic) : valable seulement pour l'élément sélectionné, à l'arrêt.
  const [textEditRaw, setTextEdit] = useState<TextEditState | null>(null);
  // Partie sélectionnée dans une animation sur mesure (valable pour l'élément sélectionné).
  const [partSel, setPartSel] = useState<{ id: string; part: string } | null>(null);
  const selectedPart = partSel && partSel.id === selectedElementId ? partSel.part : null;
  const selectPart = (part: string | null) => setPartSel(part && selectedElementId ? { id: selectedElementId, part } : null);
  const selectElement = (id: string | null) => {
    if (id !== selectedElementId) {
      setTextEdit(null);
      setPartSel(null);
    }
    setSelectedElementId(id);
  };
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("saved");
  const [cloudState, setCloudState] = useState<CloudStateKind | null>(null);

  /* ----------------------- synchronisation cloud ----------------------- */
  // Version distante connue (updated_at) : undefined = projet jamais synchronisé.
  const remoteVersionRef = useRef<string | undefined>(undefined);
  // Prochaine sauvegarde à ignorer (le projet vient d'être chargé depuis le cloud).
  const skipSaveRef = useRef(false);
  // Modifications locales pas encore enregistrées dans le cloud.
  const dirtyRef = useRef(false);
  const projectRef = useRef(project);
  useEffect(() => {
    projectRef.current = project;
  }, [project]);

  /** Remplace le projet par sa version cloud, sans la réenregistrer. */
  const applyRemote = useCallback(
    (remote: CloudProject) => {
      skipSaveRef.current = true;
      dirtyRef.current = false;
      remoteVersionRef.current = remote.updatedAt;
      reset(remote.project);
      setCloudState("synced");
    },
    [reset]
  );

  /* Restauration après hydratation : lien ?project=, sinon localStorage puis cloud
     (si plus récent). Déclarée APRÈS l'enregistrement des templates custom pour que
     les projets qui en utilisent passent la validation. */
  useEffect(() => {
    const restore = async () => {
      // Lien direct vers un projet (ex. créé par le MCP) : /studio?project=<id>.
      const requestedId = new URLSearchParams(window.location.search).get("project");
      if (requestedId) {
        try {
          const requested = await loadCloudProject(requestedId);
          if (requested) {
            applyRemote(requested);
            return;
          }
        } catch {
          // Projet introuvable ou cloud indisponible : on retombe sur le dernier projet.
        }
      }
      const stored = loadLatestOrDefault();
      remoteVersionRef.current = undefined;
      reset(stored);
      try {
        const cloud = await loadLatestCloudProject();
        const localIsPlaceholder = stored.id === "project-default";
        if (cloud && (localIsPlaceholder || cloud.project.id === stored.id || Date.parse(cloud.updatedAt) > Date.parse(stored.updatedAt))) {
          applyRemote(cloud);
        }
      } catch {
        // Cloud indisponible : on garde le local, erreur silencieuse (assumé).
      }
    };
    void restore();
  }, [reset, applyRemote]);

  const { time, playing, duration, sceneIndex, seek, setPlaying } = clock;

  const selection = computeSelection(project, selectedElementId);
  const textEdit = textEditRaw && textEditRaw.id === selectedElementId && !playing ? textEditRaw : null;

  /* ------------------------------- médias -------------------------------- */
  // URL de lecture signées des médias du projet (renouvelées quand la liste change).
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const mediaKey = project.media.map((m) => m.id).join("|");
  useEffect(() => {
    const missing = project.media.filter((m) => !mediaUrls[m.id]);
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/studio/media/urls", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assets: missing.map((m) => ({ id: m.id, storagePath: m.storagePath })) }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as { urls?: Record<string, string>; error?: string } | null;
      if (cancelled) return;
      if (body?.urls) setMediaUrls((prev) => ({ ...prev, ...body.urls }));
      if (!res || !res.ok || !body?.urls) {
        toastsRef.current.error(body?.error ?? (res ? `Erreur ${res.status}` : "Failed to fetch"), "media");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaKey]);

  /* ------------------------------ autosave ------------------------------ */
  // Local + cloud (Supabase RLS si configuré), sans écraser une version distante
  // plus récente (conflit signalé dans la barre du haut).
  const saveNow = useCallback(async (target: StudioProject) => {
    const ok = saveProject(target);
    setSaveState(ok ? "saved" : "error");
    const cloud = await saveProjectToCloud(target, remoteVersionRef.current).catch(
      (e: unknown) => ({ state: "error" as const, message: e instanceof Error ? e.message : String(e), updatedAt: undefined })
    );
    setCloudState(cloud.state);
    // Une seule notification par série d'échecs (la sauvegarde réessaie à chaque modification).
    if (cloud.state === "error" && !cloudErrorShownRef.current) {
      cloudErrorShownRef.current = true;
      toastsRef.current.error(cloud.message ?? "Échec de la sauvegarde cloud", "save", () => void saveNowRef.current(projectRef.current));
    }
    if (cloud.state === "synced") cloudErrorShownRef.current = false;
    if (cloud.state === "synced") {
      remoteVersionRef.current = cloud.updatedAt;
      if (projectRef.current === target) dirtyRef.current = false;
    }
  }, []);
  useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  useEffect(() => {
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      saveProject(project);
      return;
    }
    dirtyRef.current = true;
    const id = setTimeout(() => void saveNow(project), 600);
    return () => clearTimeout(id);
  }, [project, saveNow]);

  /* Rechargement en direct : si le projet a été modifié ailleurs (MCP, autre onglet)
     et qu'aucune modification locale n'est en attente, on affiche la nouvelle version. */
  useEffect(() => {
    const id = setInterval(async () => {
      if (document.visibilityState !== "visible" || dirtyRef.current) return;
      const current = projectRef.current;
      if (remoteVersionRef.current === undefined) return;
      try {
        const version = await fetchCloudVersion(current.id);
        if (!version || Date.parse(version) <= Date.parse(remoteVersionRef.current) + 1) return;
        if (dirtyRef.current || projectRef.current !== current) return;
        const remote = await loadCloudProject(current.id);
        if (remote) applyRemote(remote);
      } catch {
        // Réseau indisponible : nouvel essai au prochain intervalle.
      }
    }, 4000);
    return () => clearInterval(id);
  }, [applyRemote]);

  /** Conflit : recharger la version distante… */
  const reloadRemote = async () => {
    const remote = await loadCloudProject(projectRef.current.id);
    if (remote) applyRemote(remote);
  };
  /** …ou garder la version locale (écrase la version distante). */
  const keepLocal = async () => {
    remoteVersionRef.current = (await fetchCloudVersion(projectRef.current.id)) ?? undefined;
    await saveNow(projectRef.current);
  };

  /* --------------------------- raccourcis clavier ---------------------------- */
  // Les actions changent à chaque rendu : le raccourci appelle toujours la dernière version.
  const shortcutsRef = useRef<{ deleteElement: (id: string) => void; duplicateElement: (id: string) => void }>({
    deleteElement: () => {},
    duplicateElement: () => {},
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
        e.preventDefault();
        redo();
      } else if (e.key === " ") {
        e.preventDefault();
        setPlaying(!playing);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedElementId) {
        e.preventDefault();
        shortcutsRef.current.deleteElement(selectedElementId);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && selectedElementId) {
        e.preventDefault();
        shortcutsRef.current.duplicateElement(selectedElementId);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        // Image par image (Maj : 1 seconde).
        e.preventDefault();
        const step = (e.shiftKey ? 1 : FRAME_SECONDS) * (e.key === "ArrowLeft" ? -1 : 1);
        setPlaying(false);
        seek(Math.max(0, Math.min(duration - FRAME_SECONDS, clock.store.get() + step)));
      } else if (e.key === "Escape") {
        setSelectedElementId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, playing, setPlaying, selectedElementId, seek, clock.store, duration]);

  /* ------------------------------ navigation ------------------------------ */
  const offsets = sceneOffsets(project);

  const jumpToScene = (index: number) => seek(offsets[index] + 0.001);

  const addScene = () => commit(
    { ...project, scenes: [...project.scenes, makeScene(`Scène ${project.scenes.length + 1}`)] },
    "add-scene"
  );

  const deleteScene = (index: number) => {
    if (project.scenes.length <= 1) return;
    commit({ ...project, scenes: project.scenes.filter((_, i) => i !== index) }, "delete-scene");
    seek(0);
  };

  const renameScene = (index: number, name: string) =>
    commit(
      { ...project, scenes: project.scenes.map((s, i) => (i === index ? { ...s, name } : s)) },
      "rename-scene",
      `rename:${project.scenes[index].id}`
    );

  const updateSceneDuration = (index: number, duration: number) =>
    commit(
      { ...project, scenes: project.scenes.map((s, i) => (i === index ? { ...s, duration } : s)) },
      "duration-scene",
      `scen-duration:${project.scenes[index].id}`
    );

  /* ---------------------------- éléments --------------------------------- */
  const addElement = (sceneIndexAt: number, templateKey: string) => {
    const scene = project.scenes[sceneIndexAt];
    if (!scene) return;
    let start = 0;
    scene.elements.forEach((el) => {
      start = Math.max(start, el.start + el.duration);
    });
    if (isPresetKey(templateKey)) return addPreset(templateKey, sceneIndexAt, start);
    const template = getStudioTemplate(templateKey);
    if (!template) return;
    // Logique calques : dans une scène qui a déjà du contenu, le nouvel élément est sans fond (superposable).
    const baseConfig = brandedConfig({ ...template.defaultConfig }, template.elementKind, project.brand);
    if (scene.elements.length > 0 || !!(template as { sandboxCode?: string }).sandboxCode) baseConfig.backgroundColor = "transparent";
    const element = makeElement(templateKey, template.elementKind, baseConfig, {
      start,
      duration: template.timelineDuration,
      label: template.name,
      timing: "fit",
    });
    let next = appendElement(project, scene.id, element);
    // Élément ajouté après les autres : la scène s'allonge pour qu'il reste visible.
    if (start + element.duration > scene.duration) {
      next = updateScene(next, scene.id, { duration: start + element.duration });
    }
    commit(next, "add-element");
    setSelectedElementId(element.id);
    seek(offsets[sceneIndexAt] + start + 0.2);
  };

  /** Template déposé à l'instant global `at` (timeline ou aperçu) : dans la scène visée, à cet instant. */
  /** Template « animation sur mesure » (préréglage) : élément complet, réglages et sons compris. */
  const addPreset = (templateKey: string, idx: number, start: number) => {
    const scene = project.scenes[idx];
    const element = scene ? makePresetElement(templateKey, project.brand, { start }) : null;
    if (!scene || !element) return;
    let next = appendElement(project, scene.id, element);
    if (start + element.duration > scene.duration) next = updateScene(next, scene.id, { duration: roundToFrame(start + element.duration) });
    commit(next, "add-element");
    setSelectedElementId(element.id);
    seek(offsets[idx] + start + Math.min(1, element.duration / 2));
  };

  const addElementAt = (templateKey: string, at: number) => {
    const idx = Math.max(0, Math.min(project.scenes.length - 1, sceneIndexAtTime(project, at)));
    const scene = project.scenes[idx];
    const start = roundToFrame(Math.max(0, Math.min(scene.duration - 0.5, at - offsets[idx])));
    if (isPresetKey(templateKey)) return addPreset(templateKey, idx, start);
    const template = getStudioTemplate(templateKey);
    if (!template) return;
    const element = makeElement(templateKey, template.elementKind, brandedConfig({ ...template.defaultConfig }, template.elementKind, project.brand), {
      start,
      duration: template.timelineDuration,
      label: template.name,
      timing: "fit",
    });
    let next = appendElement(project, scene.id, element);
    if (start + element.duration > scene.duration) {
      next = updateScene(next, scene.id, { duration: start + element.duration });
    }
    commit(next, "add-element");
    setSelectedElementId(element.id);
    seek(offsets[idx] + start + Math.min(0.6, element.duration / 2));
  };

  const changeElementTemplate = (elementId: string, newTemplateKey: string) => {
    const located = selection;
    if (!located || located.element.id !== elementId) return;
    if (located.element.custom) {
      // Calque dégroupé : devient un élément de template, posé là où était sa partie.
      const part = located.element.custom.group?.part;
      const attr = document.querySelector(`[data-element-layer="${elementId}"] iframe[data-parts]`)?.getAttribute("data-parts") ?? "";
      const row = attr.split(";").map((r) => r.split(",")).find((c) => c[0] === part);
      const center = row && row.length === 5 ? { x: (Number(row[1]) + Number(row[3])) / 2, y: (Number(row[2]) + Number(row[4])) / 2 } : undefined;
      const converted = customLayerToTemplate(project, located.scene.id, elementId, newTemplateKey, center);
      if (converted) commit(converted, "replace-template", `replace:${elementId}:${newTemplateKey}`);
      return;
    }
    const next = replaceElementTemplate(project, located.scene.id, elementId, newTemplateKey);
    if (next) commit(next, "replace-template", `replace:${elementId}:${newTemplateKey}`);
  };

  const sfxEvents = useMemo(() => projectSfxEvents(project), [project]);

  // Aperçu léger : choix mémorisé sur cet appareil.
  const [lite, setLite] = useState(false);
  useEffect(() => {
    let saved = false;
    try {
      saved = localStorage.getItem("mgsi:studio:lite") === "1";
    } catch {
      /* stockage indisponible */
    }
    if (!saved) return;
    const id = requestAnimationFrame(() => setLite(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const toggleLite = () =>
    setLite((v) => {
      try {
        localStorage.setItem("mgsi:studio:lite", v ? "0" : "1");
      } catch {
        /* stockage indisponible */
      }
      return !v;
    });

  const patchElement = (elementId: string, patch: Partial<StudioElement>) => {
    const located = selection;
    if (!located || located.element.id !== elementId) return;
    let next = updateElement(project, located.scene.id, elementId, (el) => ({ ...el, ...patch }));
    // Calques liés : un déplacement emmène tout le groupe (un seul pas d'historique).
    const dx = patch.x !== undefined ? patch.x - located.element.x : 0;
    const dy = patch.y !== undefined ? patch.y - located.element.y : 0;
    if (dx || dy) {
      for (const sib of linkedSiblings(project, elementId)) {
        next = updateElement(next, located.scene.id, sib.id, (el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
      }
    }
    // Animation qui s'allonge (élément ajouté à une liste) : la scène s'agrandit avec elle.
    if (patch.duration !== undefined) {
      const end = (patch.start ?? located.element.start) + patch.duration;
      if (end > located.scene.duration + 1e-6) next = updateScene(next, located.scene.id, { duration: roundToFrame(end) });
    }
    commit(next, "update-element", `patch:${elementId}:${Object.keys(patch).join(",")}`);
  };

  /* Grouper / dégrouper une animation sur mesure (un calque par élément). */
  const ungroupElement = (elementId: string) => {
    const { project: next, ids } = ungroupCustomElement(project, elementId);
    if (!ids.length) return;
    commit(next, "ungroup");
    setSelectedElementId(ids[0]);
  };
  const linkGroup = (elementId: string, linked: boolean) => commit(setGroupLinked(project, elementId, linked), linked ? "link-group" : "unlink-group");
  const regroupElement = (elementId: string) => {
    // Centre mesuré de chaque partie sur la scène (fraction du cadre de son calque).
    const located = computeSelection(project, elementId);
    const groupId = located?.element.custom?.group?.id;
    if (!located || !groupId) return;
    const centers: Record<string, { x: number; y: number }> = {};
    for (const el of located.scene.elements) {
      const part = el.custom?.group?.id === groupId ? el.custom.group.part : null;
      if (!part) continue;
      const attr = document.querySelector(`[data-element-layer="${el.id}"] iframe[data-parts]`)?.getAttribute("data-parts") ?? "";
      const row = attr.split(";").map((r) => r.split(",")).find((c) => c[0] === part);
      if (row && row.length === 5) centers[el.id] = { x: (Number(row[1]) + Number(row[3])) / 2, y: (Number(row[2]) + Number(row[4])) / 2 };
    }
    const { project: next, id } = regroupCustomElements(project, elementId, centers);
    if (!id) return;
    commit(next, "regroup");
    setSelectedElementId(id);
  };

  const deleteElement = (elementId: string) => {
    // Retrouve la scène de l'élément par son ID (il n'est pas forcément sélectionné).
    const located = computeSelection(project, elementId);
    if (!located) return;
    commit(removeElement(project, located.scene.id, elementId), "delete-element");
    if (selectedElementId === elementId) setSelectedElementId(null);
  };

  const addAsset = (asset: MediaAsset) => commit(addMediaAsset(projectRef.current, asset), "add-media");

  const addMediaToScene = (asset: MediaAsset) => {
    if (asset.kind === "audio") return;
    const scene = project.scenes[sceneIndex];
    if (!scene) return;
    // Au-dessus des autres médias, sous les animations (qui restent lisibles par-dessus).
    const element = makeMediaElement(asset, { start: 0, duration: scene.duration, frame: asset.kind === "image" ? "browser" : "none" });
    commit(insertMediaElement(project, scene.id, element), "add-media-element");
    setSelectedElementId(element.id);
  };

  /** Pistes audio : la musique (« main ») et les pistes en plus. */
  const changeAudioTrack = (key: string, audio: ProjectAudio | null) => commit(setAudioTrack(project, key, audio), "audio", `audio:${key}`);
  const addAudioTrackFor = (assetId: string): boolean => {
    const { project: next, key } = addAudioTrack(project, { assetId, volume: 0.8, start: 0, trimStart: 0, fadeIn: 0.5, fadeOut: 1.5 });
    if (!key) return false;
    commit(next, "add-audio-track");
    return true;
  };

  const moveLayer = (elementId: string, target: "up" | "down" | "front" | "back" | number) => {
    const located = computeSelection(project, elementId);
    if (!located) return;
    commit(moveElementLayer(project, located.scene.id, elementId, target), "move-layer");
  };

  const changeFormat = (format: ProjectFormat) => commit(setProjectFormat(project, format), "format");

  const updateBrand = (brand: BrandKit) => commit({ ...project, brand }, "brand", "brand");
  const applyBrandToProject = (brand: BrandKit) => commit(applyBrand(project, brand), "apply-brand");

  const updateSceneBackground = (index: number, background: string) =>
    commit(updateScene(project, project.scenes[index].id, { background }), "scene-background", `scene-bg:${project.scenes[index].id}`);

  const updateSceneTransition = (index: number, transition: SceneTransition | null) =>
    commit(
      updateScene(project, project.scenes[index].id, { transition }),
      "scene-transition",
      `scene-tr:${project.scenes[index].id}`
    );

  const duplicateSceneAt = (index: number) => {
    const result = duplicateScene(project, project.scenes[index].id);
    if (!result) return;
    commit(result.project, "duplicate-scene");
    seek(sceneOffsets(result.project)[index + 1] + 0.001);
  };

  const duplicateElementById = (elementId: string) => {
    const located = computeSelection(project, elementId);
    if (!located) return;
    const result = duplicateElement(project, located.scene.id, elementId);
    if (!result) return;
    commit(result.project, "duplicate-element");
    setSelectedElementId(result.elementId);
  };

  useEffect(() => {
    shortcutsRef.current = { deleteElement, duplicateElement: duplicateElementById };
  });

  /* ------------------------------- projets ------------------------------- */
  const showProject = (next: StudioProject, remoteVersion?: string) => {
    if (remoteVersion) {
      applyRemote({ project: next, updatedAt: remoteVersion });
    } else {
      remoteVersionRef.current = undefined;
      reset(next);
    }
    setSelectedElementId(null);
    seek(0);
    try {
      window.history.replaceState(null, "", `/studio?project=${encodeURIComponent(next.id)}`);
    } catch {
      // Historique indisponible : sans conséquence.
    }
  };

  const fetchProjectById = async (id: string): Promise<{ project: StudioProject; updatedAt?: string } | null> => {
    const cloud = await loadCloudProject(id).catch(() => null);
    if (cloud) return cloud;
    const local = loadLocalProject(id);
    return local ? { project: local } : null;
  };

  const openProjectById = async (id: string) => {
    await saveNow(projectRef.current);
    const found = await fetchProjectById(id);
    if (!found) throw new Error("Projet introuvable.");
    showProject(found.project, found.updatedAt);
  };

  const duplicateProjectById = async (id: string) => {
    await saveNow(projectRef.current);
    const found = id === projectRef.current.id ? { project: projectRef.current } : await fetchProjectById(id);
    if (!found) throw new Error("Projet introuvable.");
    const copy = duplicateProject(found.project);
    saveProject(copy);
    const cloud = await saveProjectToCloud(copy);
    showProject(copy, cloud.state === "synced" ? cloud.updatedAt : undefined);
  };

  const deleteProjectById = async (id: string) => {
    if (id === projectRef.current.id) return false;
    deleteLocalProject(id);
    // Cloud (si connecté) : un échec réaffiche simplement le projet dans la liste.
    await deleteCloudProject(id).catch(() => false);
    return true;
  };

  const newProject = () => {
    const fresh = makeDefaultProject();
    remoteVersionRef.current = undefined;
    reset(fresh);
    setSelectedElementId(null);
    seek(0);
    setSaveState("idle");
  };

  const leftPanel = (variant: "sidebar" | "sheet", forcedTab?: LeftPanelTab) => (
    <StudioLeftPanel
      project={project}
      currentSceneIndex={sceneIndex}
      onJumpToScene={jumpToScene}
      onAddScene={addScene}
      onDeleteScene={deleteScene}
      onRenameScene={renameScene}
      onUpdateSceneDuration={updateSceneDuration}
      onAddElement={(templateKey) => {
        addElement(sceneIndex, templateKey);
        // Mobile : on referme le panneau pour voir le résultat.
        if (variant === "sheet") setSheet(null);
      }}
      onUpdateSceneBackground={updateSceneBackground}
      onUpdateBrand={updateBrand}
      onApplyBrand={applyBrandToProject}
      mediaUrls={mediaUrls}
      onAddAsset={addAsset}
      onAddMediaToScene={(asset) => {
        addMediaToScene(asset);
        if (variant === "sheet") setSheet(null);
      }}
      onAddAudioTrack={addAudioTrackFor}
      onChangeAudioTrack={changeAudioTrack}
      onUpdateSceneTransition={updateSceneTransition}
      onDuplicateScene={duplicateSceneAt}
      variant={variant}
      forcedTab={forcedTab}
    />
  );

  const rightPanel = (variant: "sidebar" | "sheet") => (
    <StudioRightPanel
      project={project}
      selection={selection}
      time={time}
      onChangeTemplate={changeElementTemplate}
      onPatchElement={patchElement}
      onDeleteElement={deleteElement}
      onUngroup={ungroupElement}
      onRegroup={regroupElement}
      onLinkGroup={linkGroup}
      onMoveLayer={moveLayer}
      fxOpen={fxOpen}
      selectedPart={selectedPart}
      onSelectPart={selectPart}
      letterRange={textEdit && textEdit.anchor !== textEdit.focus ? [Math.min(textEdit.anchor, textEdit.focus), Math.max(textEdit.anchor, textEdit.focus)] : null}
      onToggleFx={() => setFxOpen((v) => !v)}
      onSelectElement={selectElement}
      variant={variant}
    />
  );

  const canvas = (
    <LiveTime store={clock.store}>
      {(liveTime) => (
    <StudioCanvas
      project={project}
      time={liveTime}
      playing={playing}
      sceneIndex={sceneIndex}
      selectedElementId={selectedElementId}
      onSelectElement={selectElement}
      onPatchElement={patchElement}
      onDropTemplate={(templateKey) => addElementAt(templateKey, clock.store.get())}
      textEdit={textEdit}
      onTextEdit={setTextEdit}
      selectedPart={selectedPart}
      onSelectPart={(part) => setPartSel(part && selectedElementIdRef.current ? { id: selectedElementIdRef.current, part } : null)}
      compact={compact}
    />
      )}
    </LiveTime>
  );

  // fx : éléments de template, et calques dégroupés non liés (pas une animation sur mesure entière ni un groupe lié).
  const fxAllowed = !!selection && selection.element.kind !== "media" && (!selection.element.custom || !!customLayerFxSource(selection.element));
  const stylesStrip = (
    <FxDrawer open={fxOpen && fxAllowed}>
      {selection && fxAllowed ? (
        <CompatibleStyles
          element={selection.element}
          project={project}
          onChange={changeElementTemplate}
          layout="strip"
          onClose={() => setFxOpen(false)}
        />
      ) : null}
    </FxDrawer>
  );

  const timeline = (
    <StudioTimeline
      project={project}
      time={time}
      timeStore={clock.store}
      duration={duration}
      sceneIndex={sceneIndex}
      selectedElementId={selectedElementId}
      onSelectElement={selectElement}
      onSeek={seek}
      onChangeTiming={(sceneId, elementId, timing, gesture) => {
        const current = project.scenes.find((sc) => sc.id === sceneId)?.elements.find((el) => el.id === elementId);
        if (!current) return;
        const delta = timing.start - current.start;
        const moved = Math.abs(timing.duration - current.duration) < 1e-6;
        let next = updateElement(project, sceneId, elementId, (el) => {
          // Rogner le début d'une animation sur mesure = couper le début (comme une vidéo).
          if (el.custom && !moved && delta) {
            // delta est en temps de la vidéo ; l'offset en temps du contrat (× vitesse).
            const speed = typeof el.config.speed === "number" && el.config.speed > 0 ? Math.min(20, Math.max(0.1, el.config.speed)) : 1;
            const offset = Math.max(0, Math.round(((el.custom.offset ?? 0) + delta * speed) * 1000) / 1000);
            const { offset: _o, ...rest } = el.custom;
            void _o;
            return { ...el, ...timing, custom: offset > 0 ? { ...rest, offset } : rest };
          }
          return { ...el, ...timing };
        });
        // Calques liés : un glissement déplace tout le groupe dans le temps.
        if (moved && delta) {
          for (const sib of linkedSiblings(project, elementId)) {
            next = updateElement(next, sceneId, sib.id, (el) => ({ ...el, start: Math.max(0, roundToFrame(el.start + delta)) }));
          }
        }
        commit(next, "timing-element", `timing:${elementId}:${gesture}`);
      }}
      onDeleteElement={deleteElement}
      onToggleHidden={(ids, hidden) => {
        // Une ligne de la timeline peut couvrir plusieurs scènes : chaque élément retrouve la sienne.
        let next = project;
        for (const id of ids) {
          const owner = project.scenes.find((sc) => sc.elements.some((el) => el.id === id));
          if (owner) next = updateElement(next, owner.id, id, (el) => ({ ...el, hidden: hidden ? true : undefined }));
        }
        commit(next, "toggle-hidden");
      }}
      onChangeSceneDuration={updateSceneDuration}
      onOpenFx={(id) => setFxOpen((open) => !(open && selectedElementId === id))}
      onToggleMotionBlur={(id) => {
        const loc = project.scenes.flatMap((sc) => sc.elements.map((el) => ({ sc, el }))).find((x) => x.el.id === id);
        if (!loc) return;
        commit(
          updateElement(project, loc.sc.id, id, (el) => {
            const { motionBlur: _m, ...rest } = el;
            void _m;
            return el.motionBlur ? rest : { ...rest, motionBlur: true };
          }),
          "motion-blur"
        );
      }}
      onChangeAudio={(key, patch, gesture) => {
        const track = projectAudioTracks(project).find((t) => t.key === key);
        if (!track) return;
        commit(setAudioTrack(project, key, { ...track.audio, ...patch }), "audio-clip", `audio-clip:${key}:${gesture}`);
      }}
      onToggleAudioMuted={(key) => {
        const track = projectAudioTracks(project).find((t) => t.key === key);
        if (!track) return;
        commit(setAudioTrack(project, key, { ...track.audio, muted: track.audio.muted ? undefined : true }), "audio-muted");
      }}
      onDropTemplate={(templateKey, at) => addElementAt(templateKey, at)}
      compact={compact}
    />
  );

  return (
    <div
      className={`flex flex-col overflow-hidden bg-background text-ink ${compact ? "fixed inset-0 overscroll-none" : "h-svh"}`}
      style={compact ? { touchAction: "manipulation" } : undefined}
      data-studio-layout={compact ? "compact" : "desktop"}
    >
      <StudioTopBar
        projectName={project.name}
        onRename={(name) => commit({ ...project, name }, "rename-project", `name:${name}`)}
        onNewProject={newProject}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        playing={playing}
        onTogglePlay={() => setPlaying(!playing)}
        time={time}
        timeStore={clock.store}
        duration={duration}
        saveState={saveState}
        cloudState={cloudState}
        fps={project.fps}
        format={formatOf(project)}
        onChangeFormat={changeFormat}
        lite={lite}
        onToggleLite={toggleLite}
        onReloadRemote={() => void reloadRemote()}
        onKeepLocal={() => void keepLocal()}
        compact={compact}
        projectsSlot={
          <ProjectsMenu
            currentProjectId={project.id}
            onOpen={openProjectById}
            onDuplicate={duplicateProjectById}
            onDelete={deleteProjectById}
            compact={compact}
          />
        }
        exportSlot={
          <ExportButton
            projectId={project.id}
            compact={compact}
            duration={duration}
            beforeExport={async () => {
              await saveNow(projectRef.current);
              return remoteVersionRef.current !== undefined;
            }}
          />
        }
      />

      <MediaRuntimeContext.Provider value={{ urls: mediaUrls, deterministic: false, playing, lite }}>
      <LiveTime store={clock.store}>{(liveTime) => <SfxPlayer events={sfxEvents} time={liveTime} playing={playing} />}</LiveTime>
      <LiveTime store={clock.store}>
        {(liveTime) => (
          <>
            {projectAudioTracks(project).map((t) => (
              <AudioTrack
                key={t.key}
                audio={t.audio}
                url={mediaUrls[t.audio.assetId]}
                time={liveTime}
                playing={playing}
                projectDuration={duration}
                assetDuration={project.media.find((m) => m.id === t.audio.assetId)?.duration}
              />
            ))}
          </>
        )}
      </LiveTime>
      {compact ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col">
            {canvas}
            {timeline}
          </div>
          <MobileNav open={sheet} onOpen={setSheet} hasSelection={selection !== null} />
          {sheet ? (
            <MobileSheet title={MOBILE_TABS.find((t) => t.id === sheet)?.label ?? ""} onClose={() => setSheet(null)}>
              {sheet === "properties" ? rightPanel("sheet") : leftPanel("sheet", sheet)}
            </MobileSheet>
          ) : null}
        </>
      ) : (
        <div className="flex min-h-0 flex-1">
          {leftPanel("sidebar")}
          <div className="flex min-w-0 flex-1 flex-col">
            {canvas}
            {stylesStrip}
            {timeline}
          </div>
          {rightPanel("sidebar")}
        </div>
      )}
      </MediaRuntimeContext.Provider>
    </div>
  );
}
