/**
 * Fonction AWS Lambda de rendu vidéo MotionGraphic.
 *
 * Reçoit une tâche préparée et signée par le Studio (aucun secret stocké ici) :
 * 1. ouvre la page de rendu du Studio (URL signée) dans Chromium ;
 * 2. pour chaque image : seek(t) puis capture JPEG, envoyée à ffmpeg (H.264) ;
 * 3. mixe l'audio (musique et sons, en URL signées) ;
 * 4. dépose le MP4 à l'URL de dépôt signée ;
 * 5. signale la progression et le résultat au Studio (URL de progression signée).
 *
 * Trois modes (champ « mode ») :
 * - full  (défaut) : toute la vidéo sur cette machine, audio compris ;
 * - chunk : une plage d'images [start, end) encodée en segment vidéo muet ; plusieurs
 *           machines rendent les morceaux en parallèle ;
 * - merge : recolle les segments sans réencodage (concat), ajoute musique et sons.
 *
 * Contrat d'entrée (v1) : voir src/lib/render/lambda.ts (RenderTask).
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import chromium from "@sparticuz/chromium";
import { chromium as playwright } from "playwright-core";
import ffmpegStatic from "ffmpeg-static";

const PROGRESS_EVERY_MS = 1000;

/** Réglages de qualité (surchargeables pour des essais : variables d'environnement de la fonction). */
// Capture PNG (sans perte : pas de blocs JPEG dans les dégradés sombres) puis H.264 soigné :
// CRF 16, preset medium, aq-mode 3 (protège les zones sombres). L'encodage reste bien plus
// rapide que la capture, il ne ralentit donc pas le rendu.
const QUALITY = {
  capture: process.env.RENDER_CAPTURE || "png",
  jpeg: Number(process.env.RENDER_JPEG_QUALITY || 95),
  crf: String(process.env.RENDER_CRF || "16"),
  preset: process.env.RENDER_PRESET || "medium",
  tune: process.env.RENDER_TUNE || "",
  params: process.env.RENDER_X264_PARAMS ?? "aq-mode=3",
  pixFmt: process.env.RENDER_PIX_FMT || "yuv420p",
  /** Sur-échantillonnage : capture à N fois la résolution, réduite ensuite (lanczos). */
  supersample: Number(process.env.RENDER_SUPERSAMPLE || 1),
};

/** Vérifie la forme de la tâche (refuse toute entrée inattendue). */
function parseTask(event) {
  const task = typeof event === "string" ? JSON.parse(event) : event?.body ? JSON.parse(event.body) : event;
  const httpsUrl = (u) => typeof u === "string" && /^https?:\/\//.test(u);
  if (!task || task.v !== 1) throw new Error("Tâche de rendu invalide (version).");
  task.mode ??= "full";
  if (!["full", "chunk", "merge"].includes(task.mode)) throw new Error("Mode de rendu invalide.");
  if (typeof task.jobId !== "string" || !/^[\w-]{8,64}$/.test(task.jobId)) throw new Error("jobId invalide.");
  if (!httpsUrl(task.progressUrl) || !httpsUrl(task.upload?.url)) throw new Error("URL invalide.");
  if (task.mode !== "merge" && !httpsUrl(task.renderUrl)) throw new Error("URL invalide.");
  task.fps ??= 30;
  if (task.fps !== 30 && task.fps !== 60) throw new Error("Cadence invalide (30 ou 60 i/s).");
  if (!Number.isInteger(task.frames) || task.frames < 1 || task.frames > 60 * 60 * 5) throw new Error("Nombre d'images invalide.");
  const o = task.output;
  if (!o || !Number.isInteger(o.width) || !Number.isInteger(o.height) || o.width < 16 || o.height < 16 || o.width > 3840 || o.height > 3840) {
    throw new Error("Taille de sortie invalide.");
  }
  if (task.mode === "chunk") {
    const r = task.range;
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0 || r.end <= r.start || r.end > task.frames) {
      throw new Error("Plage d'images invalide.");
    }
    if (!Number.isInteger(task.chunk) || !Number.isInteger(task.chunks) || task.chunk < 0 || task.chunk >= task.chunks || task.chunks > 50) {
      throw new Error("Morceau invalide.");
    }
  }
  if (task.mode === "merge") {
    if (!Array.isArray(task.parts) || !task.parts.length || task.parts.length > 50 || !task.parts.every(httpsUrl)) {
      throw new Error("Morceaux invalides.");
    }
  }
  const okArgs = (a) => Array.isArray(a) && a.every((x) => typeof x === "string");
  if (!okArgs(task.audio?.inputs) || !okArgs(task.audio?.map) || !okArgs(task.audio?.codec) || typeof task.audio?.filter !== "string") {
    throw new Error("Audio invalide.");
  }
  // Les entrées audio ne peuvent être que des options d'entrée connues ou des URL.
  for (let i = 0; i < task.audio.inputs.length; i += 1) {
    const a = task.audio.inputs[i];
    if (a === "-i") {
      if (!httpsUrl(task.audio.inputs[i + 1])) throw new Error("Entrée audio invalide.");
      i += 1;
    } else if (a === "-ss") {
      if (!/^\d+(\.\d+)?$/.test(task.audio.inputs[i + 1] ?? "")) throw new Error("Décalage audio invalide.");
      i += 1;
    } else throw new Error(`Option audio refusée : ${a}`);
  }
  return task;
}

async function report(task, body) {
  const extra = task.mode === "chunk" ? { chunk: task.chunk, chunks: task.chunks } : task.mode === "merge" ? { merge: true } : {};
  try {
    const res = await fetch(task.progressUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, ...extra }),
    });
    return await res.json().catch(() => null);
  } catch {
    // Le Studio relira l'état final ; une progression perdue n'est pas bloquante.
    return null;
  }
}

/** Lance ffmpeg ; renvoie l'écriture vers son entrée et la fin du processus. */
function runFfmpeg(args, withStdin) {
  const ffmpeg = spawn(process.env.FFMPEG_PATH || ffmpegStatic, ["-y", "-loglevel", "error", ...args], {
    stdio: [withStdin ? "pipe" : "ignore", "ignore", "pipe"],
  });
  let stderr = "";
  ffmpeg.stderr.on("data", (d) => (stderr += String(d)));
  const done = new Promise((resolve, reject) => {
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (${code}) : ${stderr.slice(-300)}`))));
  });
  let pipeError = null;
  ffmpeg.stdin?.on("error", (e) => (pipeError = e));
  const write = async (buf) => {
    if (pipeError) throw pipeError;
    if (!ffmpeg.stdin.write(buf)) await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
  };
  return { write, end: () => ffmpeg.stdin?.end(), done };
}

/**
 * Positionne la scène ; une image « dégradée » passagère (calque animé retiré pendant
 * qu'on l'attendait, au changement de scène) est simplement recalculée.
 */
async function seekStable(page, t) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await page.evaluate((time) => window.__mgsiRender.seek(time), t);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 4 || !message.includes("FRAME_DÉGRADÉE")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}

/** Ouvre la page de rendu et envoie les images [from, to) à ffmpeg. */
async function renderFrames(task, from, to, ffmpeg, timing) {
  const browser = await playwright.launch({
    executablePath: process.env.CHROMIUM_PATH || (await chromium.executablePath()),
    // CHROMIUM_ARGS=lambda : réglages exacts d'AWS Lambda avec un Chrome local (tests).
    args: process.env.CHROMIUM_PATH && process.env.CHROMIUM_ARGS !== "lambda" ? ["--no-sandbox"] : chromium.args,
    headless: true,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: task.viewport.width, height: task.viewport.height },
      deviceScaleFactor: task.viewport.deviceScaleFactor * QUALITY.supersample,
    });
    const page = await context.newPage();
    const response = await page.goto(task.renderUrl, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response || response.status() >= 400) throw new Error(`Page de rendu inaccessible (${response?.status() ?? "aucune réponse"}).`);
    await page.waitForFunction(() => window.__mgsiRender?.ready === true, undefined, { timeout: 45_000 });
    const incompatible = await page.evaluate(() => window.__mgsiRender?.incompatible ?? []);
    if (incompatible.length) {
      throw new Error(`Export impossible : templates non compatibles MP4 (contrat renderAt(time)) : ${incompatible.join(", ")}.`);
    }
    // Capture rapide : appel direct à Chrome (CDP), zone fixe, encodage optimisé pour la vitesse.
    const box = await page.locator("[data-render-stage]").boundingBox();
    if (!box) throw new Error("Scène de rendu introuvable.");
    const cdp = await context.newCDPSession(page);
    // scale = facteur d'échelle de l'appareil : sans lui, Chrome capture en pixels CSS
    // (1000 px de large) puis la vidéo est agrandie, donc floue.
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height, scale: task.viewport.deviceScaleFactor * QUALITY.supersample };
    const fps = task.fps || 30;
    timing.startMs = Date.now() - timing.t0;
    let lastReport = Date.now();
    for (let i = from; i < to; i += 1) {
      const a = Date.now();
      await seekStable(page, i / fps);
      const b = Date.now();
      const { data } = await cdp.send(
        "Page.captureScreenshot",
        QUALITY.capture === "png" ? { format: "png", clip, optimizeForSpeed: true } : { format: "jpeg", quality: QUALITY.jpeg, clip, optimizeForSpeed: true }
      );
      timing.seekMs += b - a;
      timing.shotMs += Date.now() - b;
      await ffmpeg.write(Buffer.from(data, "base64"));
      if (Date.now() - lastReport > PROGRESS_EVERY_MS) {
        lastReport = Date.now();
        void report(task, { status: "running", framesDone: i + 1 - from, frames: task.frames });
      }
    }
    await context.close();
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** Dépose un fichier ; demande d'abord un lien neuf au Studio (les liens signés expirent vite). */
async function uploadFile(task, file, contentType, framesDone) {
  let target = task.upload;
  const res = await report(task, { status: "uploading", framesDone, frames: task.frames });
  if (res && res.ok === false) throw new Error("Rendu annulé par le Studio.");
  const fresh = res?.upload;
  if (fresh && typeof fresh.url === "string" && /^https?:\/\//.test(fresh.url)) target = fresh;
  const upload = await fetch(target.url, {
    method: target.method || "PUT",
    headers: { "content-type": contentType, ...(target.headers || {}) },
    body: await readFile(file),
  });
  if (!upload.ok) throw new Error(`Dépôt refusé (${upload.status}) : ${(await upload.text()).slice(0, 200)}`);
}

const videoArgs = (task) => [
  "-f", "image2pipe", "-framerate", String(task.fps || 30), "-c:v", QUALITY.capture === "png" ? "png" : "mjpeg", "-i", "-",
];
const scale = (task) => `[0:v]scale=${task.output.width}:${task.output.height}:flags=lanczos,setsar=1[v]`;
// En 4K, chaque défaut est 4 fois plus petit à l'écran : CRF 18 suffit et garde des fichiers raisonnables.
const x264 = (task) => [
  "-c:v", "libx264", "-preset", QUALITY.preset, ...(QUALITY.tune ? ["-tune", QUALITY.tune] : []),
  ...(QUALITY.params ? ["-x264-params", QUALITY.params] : []),
  "-crf", process.env.RENDER_CRF || (task.output.width * task.output.height > 2_100_000 ? "18" : QUALITY.crf),
  "-pix_fmt", QUALITY.pixFmt,
];

/** Vidéo complète (audio compris) sur cette machine. */
async function runFull(task, out, timing) {
  const fps = task.fps || 30;
  const ffmpeg = runFfmpeg(
    [
      ...videoArgs(task), ...task.audio.inputs,
      "-filter_complex", `${scale(task)}${task.audio.filter}`,
      "-map", "[v]", ...task.audio.map, ...x264(task), ...task.audio.codec,
      "-t", String(task.frames / fps), "-movflags", "+faststart", out,
    ],
    true
  );
  await renderFrames(task, 0, task.frames, ffmpeg, timing).catch((e) => {
    ffmpeg.end();
    throw e;
  });
  ffmpeg.end();
  await ffmpeg.done;
  await uploadFile(task, out, "video/mp4", task.frames);
  return task.frames;
}

/** Un morceau : images [start, end), segment vidéo muet (recollé ensuite sans réencodage). */
async function runChunk(task, out, timing) {
  const { start, end } = task.range;
  const ffmpeg = runFfmpeg(
    [...videoArgs(task), "-filter_complex", scale(task), "-map", "[v]", ...x264(task), "-frames:v", String(end - start), "-an", out],
    true
  );
  await renderFrames(task, start, end, ffmpeg, timing).catch((e) => {
    ffmpeg.end();
    throw e;
  });
  ffmpeg.end();
  await ffmpeg.done;
  await uploadFile(task, out, "video/mp4", end - start);
  return end - start;
}

/** Assemblage : télécharge les morceaux, les recolle (copie), ajoute musique et sons. */
async function runMerge(task, out, dir) {
  const files = [];
  await Promise.all(
    task.parts.map(async (url, i) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Morceau ${i + 1} introuvable (${res.status}).`);
      const file = path.join(dir, `part-${String(i).padStart(3, "0")}.mp4`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      files[i] = file;
    })
  );
  const list = path.join(dir, "list.txt");
  await writeFile(list, files.map((f) => `file '${f}'`).join("\n"));
  const fps = task.fps || 30;
  const hasAudio = task.audio.map.length > 0;
  const ffmpeg = runFfmpeg(
    [
      "-f", "concat", "-safe", "0", "-i", list,
      ...task.audio.inputs,
      ...(hasAudio ? ["-filter_complex", task.audio.filter.replace(/^;/, "")] : []),
      "-map", "0:v", ...task.audio.map,
      "-c:v", "copy", ...task.audio.codec,
      "-t", String(task.frames / fps), "-movflags", "+faststart", out,
    ],
    false
  );
  await ffmpeg.done;
  await uploadFile(task, out, "video/mp4", task.frames);
  return task.frames;
}

export async function handler(event) {
  const task = parseTask(event);
  const label = task.mode === "chunk" ? `${task.jobId}-c${task.chunk}` : `${task.jobId}-${task.mode}`;
  const dir = path.join(tmpdir(), label);
  const out = path.join(dir, "out.mp4");
  const timing = { t0: Date.now(), seekMs: 0, shotMs: 0, startMs: 0 };
  try {
    await mkdir(dir, { recursive: true });
    if (task.mode !== "merge") await report(task, { status: "running", framesDone: 0, frames: task.frames });
    const frames =
      task.mode === "chunk" ? await runChunk(task, out, timing) : task.mode === "merge" ? await runMerge(task, out, dir) : await runFull(task, out, timing);
    const size = (await stat(out)).size;
    const seconds = Math.round((Date.now() - timing.t0) / 1000);
    const measures = { seekMs: timing.seekMs, shotMs: timing.shotMs, startMs: timing.startMs };
    console.log(JSON.stringify({ job: label, frames, seconds, ...measures, perFrameMs: task.mode === "merge" ? 0 : Math.round((timing.seekMs + timing.shotMs) / frames) }));
    const status = task.mode === "chunk" ? "chunk-done" : "done";
    await report(task, { status, framesDone: frames, frames: task.frames, sizeBytes: size, seconds, timing: measures });
    return { ok: true, jobId: task.jobId, mode: task.mode, sizeBytes: size };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await report(task, { status: "error", error: message.slice(0, 500) });
    return { ok: false, jobId: task.jobId, mode: task.mode, error: message };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
