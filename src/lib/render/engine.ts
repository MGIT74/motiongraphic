import "server-only";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright-core";
import { renderStageSize } from "./stage-size";
import { projectSfxEvents, sfxPath } from "@/lib/studio/sfx";
import type { SfxKey } from "@/lib/studio/custom-animation";
import { adminSupabase, loadStoredProject } from "./server-projects";
import { signRenderToken } from "./token";
import { projectAudioTracks, projectDuration } from "@/lib/studio/project-model";
import { downloadMedia, signedMediaUrls } from "@/lib/media/server";
import { invokeRenderLambda, lambdaEnabled, type RenderTask } from "./lambda";
import { exportLimitMessage, exportTooLong, normalizeExportOptions, planChunks, resolutionScale, type ExportOptions } from "./limits";

/**
 * Moteur de rendu vidéo (serveur) :
 * 1. un Chromium sans fenêtre ouvre /render/<projet> (jeton signé) ;
 * 2. pour chaque image (30 i/s) : seek(t) puis capture JPEG en résolution finale ;
 * 3. les images sont envoyées à ffmpeg (H.264, yuv420p, faststart) ;
 * 4. le MP4 est déposé dans Supabase Storage (bucket privé « studio-renders »)
 *    avec un lien signé 7 jours — à défaut, servi par le serveur (lien signé).
 * Un seul rendu à la fois (file d'attente) pour préserver la mémoire du serveur.
 */

export type RenderStatus = "pending" | "running" | "done" | "error";

export interface RenderJob {
  id: string;
  projectId: string;
  userId: string;
  status: RenderStatus;
  progress: number; // 0..1
  frames: number;
  framesDone: number;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  storagePath?: string;
  /** Raison de l'échec du dépôt dans Supabase Storage (diagnostic). */
  storageError?: string;
  localPath?: string;
  width?: number;
  height?: number;
  duration?: number;
  /** Images par seconde (30 ou 60) et facteur de taille (1 = 1080p, 2 = 4K). */
  fps?: number;
  scale?: number;
  /** Rendu effectué par AWS Lambda (progression reçue par /progress). */
  lambda?: boolean;
  sizeBytes?: number;
  /** Rendu en parallèle : nombre de morceaux et images faites par morceau. */
  chunks?: number;
  chunkFrames?: number[];
  /** Assemblage lancé (une seule fois). */
  merging?: boolean;
  /** Sérialise les fins de morceaux (deux morceaux peuvent finir en même temps). */
  mergeLock?: Promise<void>;
  /** File d'attente : machines AWS prévues, lancement effectif, morceaux terminés. */
  machines?: number;
  dispatched?: boolean;
  chunksDone?: Set<number>;
  /** Temps-machine AWS cumulé (s), pour le suivi des coûts. */
  machineSeconds?: number;
  /** Dernier signe de vie (ms) : détecte un rendu bloqué. */
  lastSeen?: number;
}

const BUCKET = "studio-renders";
const jobs = new Map<string, RenderJob>();
let queue: Promise<void> = Promise.resolve();

/* ------------------------------------------------------------------ */
/* Navigateur                                                          */
/* ------------------------------------------------------------------ */

let browserPromise: Promise<Browser> | null = null;

async function chromiumExecutable(): Promise<{ executablePath: string; args: string[]; libDir?: string }> {
  const fromEnv = process.env.CHROMIUM_PATH;
  if (fromEnv && existsSync(fromEnv)) return { executablePath: fromEnv, args: ["--no-sandbox"] };
  // RENDER_USE_BUNDLED_CHROMIUM=1 force le Chromium autonome (tests).
  if (process.env.RENDER_USE_BUNDLED_CHROMIUM !== "1") {
    for (const candidate of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
      if (existsSync(candidate)) return { executablePath: candidate, args: ["--no-sandbox"] };
    }
  }
  // Chromium autonome livré par npm : aucune installation système.
  const sparticuz = (await import("@sparticuz/chromium")).default;
  const executablePath = await sparticuz.executablePath();
  // Ses bibliothèques (libnss3, libnspr4…) ne sont extraites par le paquet que sur
  // AWS Lambda — et jamais si /tmp/chromium existe déjà. On les extrait nous-mêmes.
  const libDir = await ensureBundledLibs();
  // Les options du paquet visent AWS Lambda : « --single-process » y fait tomber le
  // navigateur dès qu'un contexte se ferme (2e rendu impossible). Sur un serveur, multi-processus.
  const args = sparticuz.args.filter((arg) => arg !== "--single-process");
  return { executablePath, args, libDir };
}

/** Extrait al2023.tar.br (bibliothèques du Chromium autonome) dans /tmp/al2023/lib. */
async function ensureBundledLibs(): Promise<string | undefined> {
  const target = path.join(os.tmpdir(), "al2023");
  const libDir = path.join(target, "lib");
  if (existsSync(path.join(libDir, "libnspr4.so"))) return libDir;
  try {
    const { createRequire } = await import("node:module");
    const entry = createRequire(path.join(process.cwd(), "package.json")).resolve("@sparticuz/chromium");
    // build/index.js → ../bin/al2023.tar.br
    let dir = path.dirname(entry);
    while (!existsSync(path.join(dir, "bin", "al2023.tar.br")) && dir !== path.dirname(dir)) dir = path.dirname(dir);
    const archive = path.join(dir, "bin", "al2023.tar.br");
    if (!existsSync(archive)) return undefined;
    const { brotliDecompressSync } = await import("node:zlib");
    const tarball = brotliDecompressSync(await readFile(archive));
    await mkdir(target, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      const tar = spawn("tar", ["-x", "-C", target], { stdio: ["pipe", "ignore", "pipe"] });
      let err = "";
      tar.stderr.on("data", (d) => (err += String(d)));
      tar.on("error", reject);
      tar.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar (${code}) : ${err}`))));
      tar.stdin.end(tarball);
    });
    return existsSync(libDir) ? libDir : undefined;
  } catch {
    return undefined;
  }
}

export async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    const browser = await browserPromise.catch(() => null);
    if (browser?.isConnected()) return browser;
  }
  browserPromise = (async () => {
    const { chromium } = await import("playwright-core");
    const { executablePath, args, libDir } = await chromiumExecutable();
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    if (libDir) env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":");
    env.FONTCONFIG_PATH ??= path.join(os.tmpdir(), "fonts");
    const browser = await chromium.launch({ executablePath, args, headless: true, env });
    browser.on("disconnected", () => {
      browserPromise = null;
    });
    return browser;
  })();
  return browserPromise;
}

/** URL de base que le navigateur interne utilise pour joindre l'application. */
let detectedBaseUrl: string | undefined;
export function rememberBaseUrl(url: string | undefined) {
  if (url && !detectedBaseUrl) detectedBaseUrl = url.replace(/\/+$/, "");
}
function baseUrl(): string {
  return (
    process.env.RENDER_BASE_URL?.replace(/\/+$/, "") ||
    detectedBaseUrl ||
    `http://127.0.0.1:${process.env.PORT || 3000}`
  );
}

async function openStage(projectId: string, scale?: number, fps = 30) {
  const stored = await loadStoredProject(projectId);
  if (!stored) throw new Error(`Projet introuvable : ${projectId}`);
  const size = renderStageSize(stored.project);
  const browser = await getBrowser();
  const context = await browser.newContext({
    // URL interne (notre propre site) : le Chromium autonome n'embarque pas les certificats racine.
    ignoreHTTPSErrors: true,
    viewport: { width: Math.round(size.width), height: Math.round(size.height) },
    deviceScaleFactor: scale ?? size.deviceScaleFactor,
  });
  const page = await context.newPage();
  const url = `${baseUrl()}/render/${encodeURIComponent(projectId)}?k=${signRenderToken("render", projectId)}${fps === 60 ? "&fps=60" : ""}`;
  const response = await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  if (!response || response.status() >= 400) {
    await context.close();
    throw new Error(`Page de rendu inaccessible (${response?.status() ?? "aucune réponse"}) : ${baseUrl()}`);
  }
  await page.waitForFunction(() => window.__mgsiRender?.ready === true, undefined, { timeout: 30_000 });
  const incompatible = (await page.evaluate(() => window.__mgsiRender?.incompatible ?? [])) as string[];
  if (incompatible.length > 0) {
    await context.close();
    throw new Error(
      `Export impossible : templates non compatibles MP4 (contrat renderAt(time)) : ${incompatible.join(", ")}. Retirez ces éléments ou les remplacer par un style pilotable.`
    );
  }
  return { stored, context, page, size };
}

/* ------------------------------------------------------------------ */
/* Aperçu d'une image                                                  */
/* ------------------------------------------------------------------ */

/** Capture JPEG d'un instant du projet (largeur 960 px par défaut). */
export async function previewFrame(projectId: string, time: number, width = 960): Promise<Buffer> {
  const stored = await loadStoredProject(projectId);
  if (!stored) throw new Error(`Projet introuvable : ${projectId}`);
  const size = renderStageSize(stored.project);
  const scale = Math.max(0.25, Math.min(2, width / size.width));
  const { context, page } = await openStage(projectId, scale);
  try {
    const duration = projectDuration(stored.project);
    const t = Math.max(0, Math.min(duration - 1 / 30, time));
    await page.evaluate((value) => window.__mgsiRender!.seek(value), t);
    return await page.locator("[data-render-stage]").screenshot({ type: "jpeg", quality: 85 });
  } finally {
    await context.close();
  }
}

/* ------------------------------------------------------------------ */
/* Rendu MP4                                                           */
/* ------------------------------------------------------------------ */

/**
 * Positionne la scène ; une image « dégradée » passagère (calque animé retiré pendant
 * qu'on l'attendait, au changement de scène) est simplement recalculée.
 */
async function seekStable(page: import("playwright-core").Page, t: number) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await page.evaluate((time) => window.__mgsiRender!.seek(time), t);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 4 || !message.includes("FRAME_DÉGRADÉE")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}

export async function ffmpegPath(): Promise<string> {
  if (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  const mod = (await import("ffmpeg-static")) as unknown as { default?: string } | string;
  const resolved = typeof mod === "string" ? mod : mod.default;
  if (!resolved || !existsSync(resolved)) throw new Error("ffmpeg introuvable (paquet ffmpeg-static).");
  return resolved;
}

async function persistJob(job: RenderJob) {
  try {
    const client = await adminSupabase();
    const base = {
      id: job.id,
      project_id: job.projectId,
      user_id: job.userId,
      status: job.status,
      format: "mp4",
      resolution: (job.scale ?? 1) > 1 ? "4k" : "1080p",
      fps: job.fps ?? 30,
      storage_path: job.storagePath ?? null,
      error: job.error?.slice(0, 500) ?? null,
      updated_at: new Date().toISOString(),
    };
    // Colonnes de suivi (migration 0018) : si elles manquent encore, on enregistre l'essentiel.
    const { error } = await client.from("studio_renders").upsert(
      {
        ...base,
        started_at: job.dispatched ? (job.startedAt ?? new Date().toISOString()) : null,
        finished_at: job.finishedAt ?? null,
        video_seconds: job.duration ?? null,
        machine_seconds: job.machineSeconds ? Math.round(job.machineSeconds) : null,
        chunks: job.chunks ?? (job.dispatched ? 1 : null),
      },
      { onConflict: "id" }
    );
    if (error) await client.from("studio_renders").upsert(base, { onConflict: "id" });
  } catch {
    // Table indisponible : l'état reste en mémoire (perdu au redémarrage).
  }
}

/** Démarre (en file d'attente) le rendu MP4 d'un projet enregistré. */
export class RenderForbiddenError extends Error {}

export async function startRender(projectId: string, requested?: Partial<ExportOptions>, ownerId?: string): Promise<RenderJob> {
  const options = normalizeExportOptions(requested);
  const scale = resolutionScale(options);
  const stored = await loadStoredProject(projectId);
  if (!stored) throw new Error(`Projet introuvable dans le cloud : ${projectId}`);
  // Vérifié AVANT la mise en file : on ne rend jamais le projet d'un autre utilisateur.
  if (ownerId && stored.userId !== ownerId) throw new RenderForbiddenError("Projet d'un autre utilisateur.");
  const duration = projectDuration(stored.project);
  if (exportTooLong(duration)) throw new Error(exportLimitMessage(duration));
  const job: RenderJob = {
    id: randomUUID(),
    projectId,
    userId: stored.userId,
    status: "pending",
    progress: 0,
    frames: Math.max(1, Math.round(duration * options.fps)),
    framesDone: 0,
    width: stored.project.width * scale,
    height: stored.project.height * scale,
    duration,
    fps: options.fps,
    scale,
  };
  jobs.set(job.id, job);
  if (lambdaEnabled()) {
    // AWS Lambda : l'export entre dans la file ; il part dès que des machines sont libres.
    job.lambda = true;
    job.machines = plannedChunks(job).length;
    await persistJob(job);
    waiting.push(job.id);
    await pump();
    return job;
  }
  await persistJob(job);
  queue = queue.then(() => runRender(job)).catch(() => undefined);
  return job;
}

/* ------------------------------------------------------------------ */
/* File d'attente des exports AWS Lambda                               */
/* ------------------------------------------------------------------ */

/**
 * Machines AWS utilisables en même temps (quota « Concurrent executions » du compte).
 * Un export n'est lancé que si toutes ses machines sont libres : au-delà, il attend son
 * tour au lieu d'être mis en attente chez AWS (où il serait abandonné au bout de 15 min).
 */
export function renderCapacity(): number {
  return Math.max(1, Math.floor(Number(process.env.RENDER_LAMBDA_CAPACITY) || 10));
}

/** Coût de capture mesuré sur AWS (~0,32 s par image 1080p), arrondi ; démarrage d'une machine. */
const SECONDS_PER_FRAME = 0.35;
const MACHINE_STARTUP_SECONDS = 20;

/** Exports en attente, dans l'ordre d'arrivée. */
const waiting: string[] = [];

/** Plages d'images d'un export, bornées par la capacité (jamais plus de machines que le quota). */
function plannedChunks(job: RenderJob, maxChunks?: number) {
  // RENDER_MAX_CHUNKS : réduit le parallélisme (comparaison) ; 1 = rendu d'un seul tenant.
  const cap = Math.min(renderCapacity(), maxChunks ?? (Number(process.env.RENDER_MAX_CHUNKS) || Infinity));
  // Une image 4K coûte environ 2,5 images 1080p à capturer.
  return planChunks(job.frames, { fps: job.fps ?? 30, weight: (job.scale ?? 1) > 1 ? 2.5 : 1, maxChunks: cap });
}

/** Machines occupées par un export lancé et pas encore terminé. */
function busyMachinesOf(job: RenderJob): number {
  if (!job.dispatched || job.status === "done" || job.status === "error") return 0;
  if (job.chunks && job.chunks > 1) return job.chunks - (job.chunksDone?.size ?? 0) + (job.merging ? 1 : 0);
  return 1;
}

export function busyMachines(): number {
  let n = 0;
  for (const job of jobs.values()) if (job.lambda) n += busyMachinesOf(job);
  return n;
}

/** Temps-machine estimé (s) d'un export, et ce qu'il en reste. */
function workSeconds(job: RenderJob): number {
  const weight = (job.scale ?? 1) > 1 ? 2.5 : 1;
  return job.frames * weight * SECONDS_PER_FRAME + (job.machines ?? 1) * MACHINE_STARTUP_SECONDS;
}
function remainingWork(job: RenderJob): number {
  return workSeconds(job) * (1 - Math.min(1, job.progress));
}

/** Position dans la file (1 = le prochain) et attente estimée avant le lancement (s). */
export function queueInfo(job: RenderJob): { position: number; waitSeconds: number } | null {
  const index = waiting.indexOf(job.id);
  if (index < 0) return null;
  let work = 0;
  for (const other of jobs.values()) if (other.lambda && other.dispatched && busyMachinesOf(other) > 0) work += remainingWork(other);
  for (const id of waiting.slice(0, index)) {
    const ahead = jobs.get(id);
    if (ahead) work += workSeconds(ahead);
  }
  return { position: index + 1, waitSeconds: Math.max(5, Math.round(work / renderCapacity())) };
}

/** Lance un export de la file sur AWS Lambda. */
async function dispatch(job: RenderJob) {
  job.dispatched = true;
  job.startedAt = new Date().toISOString();
  job.lastSeen = Date.now();
  try {
    const stored = await loadStoredProject(job.projectId);
    if (!stored) throw new Error("Projet introuvable dans le cloud.");
    const tasks = await buildLambdaTasks(job, stored.project);
    job.machines = tasks.length;
    await persistJob(job);
    await Promise.all(tasks.map((task) => invokeRenderLambda(task)));
  } catch (error) {
    job.status = "error";
    job.error = error instanceof Error ? error.message : String(error);
    job.finishedAt = new Date().toISOString();
    await persistJob(job);
  }
}

let pumping = false;
/** Lance les exports en attente tant que des machines sont libres (strictement dans l'ordre). */
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    expireStuckJobs();
    while (waiting.length) {
      const job = jobs.get(waiting[0]);
      if (!job || job.status !== "pending") {
        waiting.shift();
        continue;
      }
      if (busyMachines() + (job.machines ?? 1) > renderCapacity()) break;
      waiting.shift();
      await dispatch(job);
    }
  } finally {
    pumping = false;
  }
}

/** Un export sans nouvelles depuis 16 min (limite Lambda : 15 min) libère ses machines. */
function expireStuckJobs() {
  const now = Date.now();
  for (const job of jobs.values()) {
    if (!job.lambda || !job.dispatched || job.status === "done" || job.status === "error") continue;
    if (now - (job.lastSeen ?? now) > 16 * 60_000) {
      job.status = "error";
      job.error = "Rendu interrompu sur AWS (aucune nouvelle depuis 16 min). Relancez l'export.";
      job.finishedAt = new Date().toISOString();
      void persistJob(job);
      void removeParts(job);
    }
  }
}

// Filet de sécurité : relance la file et détecte les rendus bloqués, même sans activité.
const pumpTimer = setInterval(() => void pump(), 15_000);
pumpTimer.unref?.();

/** Exports d'un utilisateur en attente ou en cours (pour la limite par utilisateur). */
export function activeRendersOf(userId: string): number {
  let n = 0;
  for (const job of jobs.values()) if (job.userId === userId && (job.status === "pending" || job.status === "running")) n += 1;
  return n;
}

/** Vue d'ensemble pour l'admin. */
export function renderQueueSnapshot() {
  const live = [...jobs.values()]
    .filter((j) => j.lambda && (j.status === "pending" || j.status === "running"))
    .map((j) => ({
      id: j.id,
      userId: j.userId,
      projectId: j.projectId,
      status: j.status,
      queued: !j.dispatched,
      position: queueInfo(j)?.position ?? null,
      waitSeconds: queueInfo(j)?.waitSeconds ?? null,
      progress: Math.round(j.progress * 100),
      machines: j.machines ?? 1,
      busy: busyMachinesOf(j),
      videoSeconds: j.duration ?? null,
      fps: j.fps ?? 30,
      startedAt: j.startedAt ?? null,
    }));
  return { capacity: renderCapacity(), busy: busyMachines(), queued: waiting.length, live };
}

/** Chemin du MP4 d'un rendu dans le bucket privé. */
function renderStoragePath(job: Pick<RenderJob, "userId" | "projectId" | "id">) {
  return `${job.userId}/${job.projectId}/${job.id}.mp4`;
}

/** Dossier des morceaux d'un rendu en parallèle (supprimé après l'assemblage). */
function partsPrefix(job: Pick<RenderJob, "userId" | "projectId" | "id">) {
  return `${job.userId}/${job.projectId}/${job.id}.parts`;
}
const partName = (i: number) => `part-${String(i).padStart(3, "0")}.mp4`;

async function signedUpload(path: string): Promise<RenderTask["upload"]> {
  const client = await adminSupabase();
  const { data, error } = await client.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (error || !data?.signedUrl) throw new Error(`Lien de dépôt du rendu impossible : ${error?.message ?? "inconnu"}`);
  return { url: data.signedUrl, method: "PUT", headers: { "x-upsert": "true" } };
}

async function removeParts(job: RenderJob) {
  if (!job.chunks) return;
  try {
    const client = await adminSupabase();
    const names = Array.from({ length: job.chunks }, (_, i) => `${partsPrefix(job)}/${partName(i)}`);
    await client.storage.from(BUCKET).remove(names);
  } catch {
    // Nettoyage au mieux : des morceaux orphelins ne gênent pas le rendu.
  }
}

/** Crée le bucket privé des rendus s'il n'existe pas ; renvoie la raison d'un échec. */
async function ensureRenderBucket(client: Awaited<ReturnType<typeof adminSupabase>>): Promise<string | undefined> {
  const { data: buckets, error: listError } = await client.storage.listBuckets();
  if (listError) return `listBuckets : ${listError.message}`;
  if (!buckets?.some((b) => b.name === BUCKET)) {
    const { error: createError } = await client.storage.createBucket(BUCKET, { public: false });
    if (createError && !/already exists/i.test(createError.message)) return `createBucket : ${createError.message}`;
  }
  return undefined;
}

function lambdaSite(): string {
  const site = (process.env.RENDER_PUBLIC_URL || publicBaseUrl()).replace(/\/+$/, "");
  if (!/^https?:\/\//.test(site) || (/127\.0\.0\.1|localhost/.test(site) && !process.env.RENDER_LAMBDA_ENDPOINT)) {
    throw new Error("Adresse publique du Studio inconnue : définissez RENDER_PUBLIC_URL (ex. https://studio.motiongraphic.si).");
  }
  return site;
}

function lambdaAudio(project: import("@/lib/studio/project-model").StudioProject, site: string) {
  return prepareAudio(project, {
    music: async (asset) => (await signedMediaUrls([asset], 3 * 3600))[asset.id] ?? null,
    sfx: (sound) => `${site}${sfxPath(sound)}`,
  });
}

/**
 * Tâches signées pour la fonction Lambda (aucun secret : uniquement des liens limités dans le temps).
 * Vidéo courte : une seule tâche complète. Sinon : un morceau par machine, en parallèle ;
 * l'assemblage est lancé par applyLambdaProgress quand tous les morceaux sont déposés.
 */
async function buildLambdaTasks(job: RenderJob, project: import("@/lib/studio/project-model").StudioProject): Promise<RenderTask[]> {
  const site = lambdaSite();
  const size = renderStageSize(project);
  const client = await adminSupabase();
  const bucketError = await ensureRenderBucket(client);
  if (bucketError) throw new Error(`Stockage des rendus indisponible : ${bucketError}`);
  job.storagePath = renderStoragePath(job);
  const base = {
    v: 1 as const,
    jobId: job.id,
    renderUrl: `${site}/render/${encodeURIComponent(job.projectId)}?k=${signRenderToken("render", job.projectId)}${job.fps === 60 ? "&fps=60" : ""}`,
    progressUrl: `${site}/api/studio/render/${job.id}/progress?k=${signRenderToken("progress", job.id)}`,
    frames: job.frames,
    fps: job.fps ?? 30,
    viewport: {
      width: Math.round(size.width),
      height: Math.round(size.height),
      deviceScaleFactor: size.deviceScaleFactor * (job.scale ?? 1),
    },
    output: { width: job.width ?? project.width, height: job.height ?? project.height },
  };
  const maxChunks = Number(process.env.RENDER_MAX_CHUNKS) || undefined;
  const ranges = plannedChunks(job, maxChunks);
  if (ranges.length === 1) {
    return [{ ...base, mode: "full", audio: await lambdaAudio(project, site), upload: await signedUpload(job.storagePath) }];
  }
  job.chunks = ranges.length;
  job.chunkFrames = ranges.map(() => 0);
  const silent = { inputs: [], filter: "", map: [], codec: [] };
  return Promise.all(
    ranges.map(async (range, chunk) => ({
      ...base,
      mode: "chunk" as const,
      range,
      chunk,
      chunks: ranges.length,
      audio: silent,
      upload: await signedUpload(`${partsPrefix(job)}/${partName(chunk)}`),
    }))
  );
}

/** Tous les morceaux sont déposés : lance l'assemblage (une seule fois). */
async function maybeMerge(job: RenderJob, chunks: number) {
  if (job.merging || job.status === "done" || job.status === "error") return;
  const client = await adminSupabase();
  // On relit le stockage (et non la mémoire) : fiable même après un redémarrage du serveur.
  const { data: listed } = await client.storage.from(BUCKET).list(partsPrefix(job), { limit: 100 });
  const names = new Set((listed ?? []).map((f) => f.name));
  const expected = Array.from({ length: chunks }, (_, i) => partName(i));
  if (!expected.every((n) => names.has(n))) return;
  job.merging = true;
  job.chunks = chunks;
  try {
    const stored = await loadStoredProject(job.projectId);
    if (!stored) throw new Error("Projet introuvable pour l'assemblage.");
    const site = lambdaSite();
    const { data: signed, error } = await client.storage
      .from(BUCKET)
      .createSignedUrls(expected.map((n) => `${partsPrefix(job)}/${n}`), 3600);
    if (error || !signed || signed.some((x) => !x.signedUrl)) throw new Error(`Liens des morceaux impossibles : ${error?.message ?? "inconnu"}`);
    job.storagePath = renderStoragePath(job);
    await invokeRenderLambda({
      v: 1,
      mode: "merge",
      jobId: job.id,
      progressUrl: `${site}/api/studio/render/${job.id}/progress?k=${signRenderToken("progress", job.id)}`,
      frames: job.frames,
      fps: job.fps ?? 30,
      viewport: { width: 1, height: 1, deviceScaleFactor: 1 },
      output: { width: job.width ?? stored.project.width, height: job.height ?? stored.project.height },
      parts: signed.map((x) => x.signedUrl as string),
      audio: await lambdaAudio(stored.project, site),
      upload: await signedUpload(job.storagePath),
    });
  } catch (error) {
    job.status = "error";
    job.error = `Assemblage impossible : ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
    job.finishedAt = new Date().toISOString();
    await persistJob(job);
    await removeParts(job);
  }
}

/** Progression envoyée par la fonction Lambda (route signée /progress). */
export async function applyLambdaProgress(
  renderId: string,
  update: {
    status?: unknown;
    framesDone?: unknown;
    frames?: unknown;
    error?: unknown;
    sizeBytes?: unknown;
    seconds?: unknown;
    chunk?: unknown;
    chunks?: unknown;
    merge?: unknown;
  }
): Promise<boolean | { upload: RenderTask["upload"] }> {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  let job = jobs.get(renderId);
  if (!job) {
    // Serveur redémarré pendant le rendu : l'état repart de la base.
    try {
      const client = await adminSupabase();
      const { data } = await client.from("studio_renders").select("*").eq("id", renderId).maybeSingle();
      if (!data) return false;
      const row = data as { id: string; project_id: string; user_id: string; status: RenderStatus; fps?: number | null; resolution?: string | null };
      job = {
        id: row.id,
        projectId: row.project_id,
        userId: row.user_id,
        status: row.status,
        progress: 0,
        frames: num(update.frames) ?? 0,
        framesDone: 0,
        lambda: true,
        fps: row.fps === 60 ? 60 : 30,
        scale: row.resolution === "4k" ? 2 : 1,
      };
      job.storagePath = renderStoragePath(job);
      jobs.set(job.id, job);
    } catch {
      return false;
    }
  }
  if (!job.lambda || job.status === "done" || job.status === "error") return false;
  job.lastSeen = Date.now();
  job.dispatched = true;
  try {
    return await applyProgress(job, update);
  } finally {
    // Des machines ont pu se libérer : on lance les exports suivants.
    void pump();
  }
}

async function applyProgress(
  job: RenderJob,
  update: Parameters<typeof applyLambdaProgress>[1]
): Promise<boolean | { upload: RenderTask["upload"] }> {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const int = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
  const chunk = int(update.chunk);
  const chunks = int(update.chunks);
  if (chunk !== undefined && chunks !== undefined && chunks > 1 && chunk < chunks) {
    // Morceau d'un rendu en parallèle.
    job.chunks ??= chunks;
    job.chunkFrames ??= Array.from({ length: chunks }, () => 0);
    job.frames ||= num(update.frames) ?? 0;
    if (update.status === "uploading") {
      try {
        return { upload: await signedUpload(`${partsPrefix(job)}/${partName(chunk)}`) };
      } catch {
        return true;
      }
    }
    if (update.status === "error") {
      job.status = "error";
      job.error = typeof update.error === "string" ? update.error.slice(0, 500) : "Rendu échoué sur AWS Lambda.";
      job.finishedAt = new Date().toISOString();
      await persistJob(job);
      await removeParts(job);
      return true;
    }
    job.chunkFrames[chunk] = Math.max(job.chunkFrames[chunk] ?? 0, num(update.framesDone) ?? 0);
    job.framesDone = Math.min(job.frames || Infinity, job.chunkFrames.reduce((a, b) => a + b, 0));
    // 95 % pour les images, le reste pour l'assemblage.
    job.progress = job.frames ? Math.min(0.95, (job.framesDone / job.frames) * 0.95) : job.progress;
    if (job.status === "pending") {
      job.status = "running";
      job.startedAt ??= new Date().toISOString();
      await persistJob(job);
    }
    if (update.status === "chunk-done") {
      (job.chunksDone ??= new Set()).add(chunk);
      job.machineSeconds = (job.machineSeconds ?? 0) + (num(update.seconds) ?? 0);
      const current = job;
      current.mergeLock = (current.mergeLock ?? Promise.resolve()).then(() => maybeMerge(current, chunks)).catch(() => undefined);
      await current.mergeLock;
    }
    return true;
  }
  if (update.status === "uploading") {
    // Rendu terminé côté Lambda : lien de dépôt neuf (les liens signés expirent vite).
    try {
      job.storagePath ??= renderStoragePath(job);
      job.framesDone = job.frames || job.framesDone;
      return { upload: await signedUpload(job.storagePath) };
    } catch {
      return true;
    }
  }
  const merged = update.merge === true;
  if (!merged) {
    job.frames = num(update.frames) ?? job.frames;
    job.framesDone = Math.min(job.frames || Infinity, num(update.framesDone) ?? job.framesDone);
    job.progress = job.frames ? job.framesDone / job.frames : job.progress;
  }
  const before = job.status;
  if (update.status === "running") {
    job.status = "running";
    job.startedAt ??= new Date().toISOString();
  } else if (update.status === "done") {
    job.status = "done";
    job.progress = 1;
    job.framesDone = job.frames;
    job.sizeBytes = num(update.sizeBytes);
    job.machineSeconds = (job.machineSeconds ?? 0) + (num(update.seconds) ?? 0);
    job.finishedAt = new Date().toISOString();
  } else if (update.status === "error") {
    job.status = "error";
    job.error = typeof update.error === "string" ? update.error.slice(0, 500) : "Rendu échoué sur AWS Lambda.";
    job.finishedAt = new Date().toISOString();
  }
  if (job.status !== before) await persistJob(job);
  if (merged && (job.status === "done" || job.status === "error")) await removeParts(job);
  return true;
}

async function runRender(job: RenderJob) {
  job.status = "running";
  job.startedAt = new Date().toISOString();
  await persistJob(job);
  const dir = path.join(os.tmpdir(), "mgsi-renders");
  await mkdir(dir, { recursive: true });
  const out = path.join(dir, `${job.id}.mp4`);
  let stage: Awaited<ReturnType<typeof openStage>> | null = null;
  try {
    const fps = job.fps ?? 30;
    const projectForSize = await loadStoredProject(job.projectId);
    const stageScale = projectForSize ? renderStageSize(projectForSize.project).deviceScaleFactor * (job.scale ?? 1) : undefined;
    stage = await openStage(job.projectId, stageScale, fps);
    const { page } = stage;
    const audioArgs = await prepareAudio(stage.stored.project, localAudioSources(dir, job.id));
    const ffmpeg = spawn(
      await ffmpegPath(),
      [
        "-y", "-loglevel", "error",
        "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-",
        ...audioArgs.inputs,
        "-filter_complex", `[0:v]scale=${job.width}:${job.height}:flags=lanczos,setsar=1[v]${audioArgs.filter}`,
        "-map", "[v]", ...audioArgs.map,
        "-c:v", "libx264", "-preset", "medium", "-x264-params", "aq-mode=3", "-crf", "16", "-pix_fmt", "yuv420p",
        ...audioArgs.codec,
        "-t", String(job.frames / fps),
        "-movflags", "+faststart", out,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );
    let stderr = "";
    ffmpeg.stderr.on("data", (d) => (stderr += String(d)));
    const done = new Promise<void>((resolve, reject) => {
      ffmpeg.on("error", reject);
      ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (${code}) : ${stderr.slice(-300)}`))));
    });
    let pipeError: Error | null = null;
    ffmpeg.stdin.on("error", (e) => (pipeError = e));
    const write = async (buf: Buffer) => {
      if (pipeError) throw pipeError;
      if (!ffmpeg.stdin.write(buf)) await new Promise<void>((resolve) => ffmpeg.stdin.once("drain", () => resolve()));
    };

    // Capture rapide (≈ 4× plus rapide que locator.screenshot) : appel direct à Chrome,
    // zone fixe de la scène, encodage optimisé pour la vitesse.
    const box = await page.locator("[data-render-stage]").boundingBox();
    if (!box) throw new Error("Scène de rendu introuvable.");
    const cdp = await page.context().newCDPSession(page);
    // scale = facteur d'échelle de l'appareil : sans lui, Chrome capture en pixels CSS
    // (1000 px de large) et la vidéo est agrandie, donc floue.
    const scale = await page.evaluate(() => window.devicePixelRatio);
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height, scale };
    for (let i = 0; i < job.frames; i += 1) {
      await seekStable(page, i / fps);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip, optimizeForSpeed: true });
      const frame = Buffer.from(data, "base64");
      await write(frame);
      job.framesDone = i + 1;
      job.progress = (i + 1) / job.frames;
    }
    ffmpeg.stdin.end();
    await done;
    job.localPath = out;

    // Dépôt dans Supabase Storage (si disponible) — durable, contrairement au disque.
    job.storageError = await uploadToStorage(job, out);
    job.status = "done";
    job.progress = 1;
  } catch (error) {
    job.status = "error";
    job.error = error instanceof Error ? error.message : String(error);
  } finally {
    job.finishedAt = new Date().toISOString();
    await stage?.context.close().catch(() => undefined);
    await persistJob(job);
  }
}

/**
 * Dépose le MP4 dans le bucket privé « studio-renders » (créé au besoin, sans
 * limite de taille propre : celle du serveur Storage s'applique). Renvoie la
 * raison d'un échec, ou undefined si le fichier est stocké.
 */
async function uploadToStorage(job: RenderJob, file: string): Promise<string | undefined> {
  try {
    const client = await adminSupabase();
    const bucketError = await ensureRenderBucket(client);
    if (bucketError) return bucketError;
    const storagePath = renderStoragePath(job);
    const { error } = await client.storage
      .from(BUCKET)
      .upload(storagePath, await readFile(file), { contentType: "video/mp4", upsert: true });
    if (error) return `upload : ${error.message}`;
    job.storagePath = storagePath;
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Piste musicale : téléchargée depuis le stockage puis mixée par ffmpeg
 * (décalage dans le fichier, début dans la vidéo, volume, fondus).
 */
export interface AudioSources {
  /** Fichier local ou URL de la musique (null : indisponible, vidéo sans musique). */
  music: (asset: import("@/lib/studio/project-model").MediaAsset) => Promise<string | null>;
  /** Fichier local ou URL d'un son intégré (null : ignoré). */
  sfx: (sound: SfxKey) => string | null;
}

/** Sources locales (rendu sur ce serveur) : musique téléchargée, sons lus sur le disque. */
function localAudioSources(dir: string, jobId: string): AudioSources {
  return {
    music: async (asset) => {
      const file = path.join(dir, `${jobId}-audio-${asset.id}`);
      return downloadMedia(asset.storagePath, file).then(() => file, () => null);
    },
    sfx: (sound) => {
      const file = path.join(process.cwd(), "public", sfxPath(sound));
      return existsSync(file) ? file : null;
    },
  };
}

export async function prepareAudio(project: import("@/lib/studio/project-model").StudioProject, sources: AudioSources) {
  const none = { inputs: [] as string[], filter: "", map: [] as string[], codec: [] as string[] };
  const inputs: string[] = [];
  const chains: string[] = [];
  const labels: string[] = [];
  let index = 1; // entrée 0 = images

  // Pistes audio : la musique du projet, puis les pistes en plus (voix off, ambiance…).
  const total = projectDuration(project);
  for (const track of projectAudioTracks(project)) {
    const audio = track.audio;
    const asset = project.media.find((m) => m.id === audio.assetId && m.kind === "audio");
    if (audio.muted || !asset || audio.start >= total) continue;
    const file = await sources.music(asset); // indisponible : piste ignorée
    if (!file) continue;
    const span = Math.max(0.1, total - audio.start);
    const available = asset.duration ? Math.max(0.1, asset.duration - audio.trimStart) : span;
    const len = Math.min(span, available, audio.length ?? Infinity);
    const fadeOut = Math.min(audio.fadeOut, len);
    const delayMs = Math.round(audio.start * 1000);
    const label = `[m${index}]`;
    inputs.push("-ss", audio.trimStart.toFixed(3), "-i", file);
    chains.push(
      `[${index}:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:${len.toFixed(3)},asetpts=N/SR/TB` +
        (audio.fadeIn > 0 ? `,afade=t=in:st=0:d=${audio.fadeIn.toFixed(3)}` : "") +
        (fadeOut > 0 ? `,afade=t=out:st=${Math.max(0, len - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}` : "") +
        `,volume=${audio.volume.toFixed(3)},adelay=${delayMs}|${delayMs}${label}`
    );
    labels.push(label);
    index += 1;
  }

  // Sons des animations (un « ding » par notification…) : un fichier par son, dupliqué à chaque instant.
  const events = projectSfxEvents(project).filter((e) => e.t < projectDuration(project));
  const bySound = new Map<SfxKey, number[]>();
  for (const e of events) bySound.set(e.sound, [...(bySound.get(e.sound) ?? []), e.t]);
  for (const [sound, times] of bySound) {
    const file = sources.sfx(sound);
    if (!file) continue;
    inputs.push("-i", file);
    const outs = times.map((_, k) => `[s${index}_${k}]`);
    chains.push(`[${index}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=0.9,asplit=${times.length}${outs.join("")}`);
    times.forEach((t, k) => {
      const ms = Math.max(0, Math.round(t * 1000));
      chains.push(`${outs[k]}adelay=${ms}|${ms}[d${index}_${k}]`);
      labels.push(`[d${index}_${k}]`);
    });
    index += 1;
  }

  if (!labels.length) return none;
  const mix = labels.length === 1 ? `${labels[0]}apad[a]` : `${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,alimiter=limit=0.95,apad[a]`;
  return {
    inputs,
    filter: ";" + [...chains, mix].join(";"),
    map: ["-map", "[a]"],
    codec: ["-c:a", "aac", "-b:a", "192k"],
  };
}

/** État d'un rendu + lien de téléchargement (signé) quand il est terminé. */
/** Position et attente estimée d'un export encore dans la file. */
function queueFields(job: RenderJob): { queuePosition?: number; waitSeconds?: number } {
  const info = job.lambda && !job.dispatched ? queueInfo(job) : null;
  return info ? { queuePosition: info.position, waitSeconds: info.waitSeconds } : {};
}

/** Remet en file un export lu en base (le serveur a redémarré avant son lancement). */
async function requeueFromRow(row: { id: string; project_id: string; user_id: string; fps?: number | null; resolution?: string | null }) {
  const stored = await loadStoredProject(row.project_id);
  if (!stored) return null;
  const fps = row.fps === 60 ? 60 : 30;
  const scale = row.resolution === "4k" ? 2 : 1;
  const duration = projectDuration(stored.project);
  const job: RenderJob = {
    id: row.id,
    projectId: row.project_id,
    userId: row.user_id,
    status: "pending",
    progress: 0,
    frames: Math.max(1, Math.round(duration * fps)),
    framesDone: 0,
    width: stored.project.width * scale,
    height: stored.project.height * scale,
    duration,
    fps,
    scale,
    lambda: true,
  };
  job.machines = plannedChunks(job).length;
  jobs.set(job.id, job);
  waiting.push(job.id);
  void pump();
  return job;
}

export async function getRender(
  renderId: string
): Promise<(RenderJob & { url?: string; sizeBytes?: number; queuePosition?: number; waitSeconds?: number }) | null> {
  let job = jobs.get(renderId);
  if (!job) {
    try {
      const client = await adminSupabase();
      const { data } = await client.from("studio_renders").select("*").eq("id", renderId).maybeSingle();
      if (!data) return null;
      const row = data as {
        id: string;
        project_id: string;
        user_id: string;
        status: RenderStatus;
        storage_path: string | null;
        error: string | null;
        updated_at?: string;
        started_at?: string | null;
        fps?: number | null;
        resolution?: string | null;
      };
      // Export resté dans la file au redémarrage du serveur : il reprend sa place.
      if (lambdaEnabled() && row.status === "pending" && row.started_at === null) {
        const requeued = await requeueFromRow(row);
        if (requeued) return { ...requeued, ...queueFields(requeued) };
      }
      // Rendu Lambda en cours : il continue même si ce serveur a redémarré (15 min au plus).
      const recent = !!row.updated_at && Date.now() - Date.parse(row.updated_at) < 16 * 60_000;
      const alive = lambdaEnabled() && (row.status === "running" || row.status === "pending") && recent;
      const interrupted = !alive && (row.status === "running" || row.status === "pending");
      job = {
        id: row.id,
        projectId: row.project_id,
        userId: row.user_id,
        status: interrupted ? "error" : row.status,
        progress: row.status === "done" ? 1 : 0,
        frames: 0,
        framesDone: 0,
        storagePath: row.storage_path ?? undefined,
        error: interrupted ? "Rendu interrompu (redémarrage du serveur). Relancez-le." : row.error ?? undefined,
      };
    } catch {
      return null;
    }
  }
  if (job.status !== "done") return { ...job, ...queueFields(job) };
  let url: string | undefined;
  if (job.storagePath) {
    try {
      const client = await adminSupabase();
      const { data } = await client.storage.from(BUCKET).createSignedUrl(job.storagePath, 7 * 24 * 3600, { download: true });
      url = data?.signedUrl;
    } catch {
      url = undefined;
    }
  }
  if (!url && job.localPath && existsSync(job.localPath)) {
    url = `${publicBaseUrl()}/api/studio/render/${job.id}/file?k=${signRenderToken("file", job.id)}`;
  }
  const sizeBytes = job.localPath && existsSync(job.localPath) ? (await stat(job.localPath)).size : job.sizeBytes;
  return { ...job, url, sizeBytes };
}

/** Fichier local d'un rendu (téléchargement de secours). */
export function localRenderFile(renderId: string): string | null {
  const file = path.join(os.tmpdir(), "mgsi-renders", `${renderId}.mp4`);
  return existsSync(file) ? file : null;
}

function publicBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || detectedBaseUrl || baseUrl()).replace(/\/+$/, "");
}
