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
 * Contrat d'entrée (v1) : voir src/lib/render/lambda.ts (RenderTask).
 */
import { spawn } from "node:child_process";
import { readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import chromium from "@sparticuz/chromium";
import { chromium as playwright } from "playwright-core";
import ffmpegStatic from "ffmpeg-static";

const PROGRESS_EVERY_MS = 1000;

/** Vérifie la forme de la tâche (refuse toute entrée inattendue). */
function parseTask(event) {
  const task = typeof event === "string" ? JSON.parse(event) : event?.body ? JSON.parse(event.body) : event;
  const httpsUrl = (u) => typeof u === "string" && /^https?:\/\//.test(u);
  if (!task || task.v !== 1) throw new Error("Tâche de rendu invalide (version).");
  if (typeof task.jobId !== "string" || !/^[\w-]{8,64}$/.test(task.jobId)) throw new Error("jobId invalide.");
  if (!httpsUrl(task.renderUrl) || !httpsUrl(task.progressUrl) || !httpsUrl(task.upload?.url)) throw new Error("URL invalide.");
  if (!Number.isInteger(task.frames) || task.frames < 1 || task.frames > 30 * 60 * 10) throw new Error("Nombre d'images invalide.");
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
  try {
    await fetch(task.progressUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    // Le Studio relira l'état final ; une progression perdue n'est pas bloquante.
  }
}

export async function handler(event) {
  const task = parseTask(event);
  const out = path.join(tmpdir(), `${task.jobId}.mp4`);
  let browser = null;
  const started = Date.now();
  try {
    await report(task, { status: "running", framesDone: 0, frames: task.frames });

    browser = await playwright.launch({
      executablePath: process.env.CHROMIUM_PATH || (await chromium.executablePath()),
      // CHROMIUM_ARGS=lambda : réglages exacts d'AWS Lambda avec un Chrome local (tests).
      args: process.env.CHROMIUM_PATH && process.env.CHROMIUM_ARGS !== "lambda" ? ["--no-sandbox"] : chromium.args,
      headless: true,
    });
    const context = await browser.newContext({
      viewport: { width: task.viewport.width, height: task.viewport.height },
      deviceScaleFactor: task.viewport.deviceScaleFactor,
    });
    const page = await context.newPage();
    const response = await page.goto(task.renderUrl, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response || response.status() >= 400) throw new Error(`Page de rendu inaccessible (${response?.status() ?? "aucune réponse"}).`);
    await page.waitForFunction(() => window.__mgsiRender?.ready === true, undefined, { timeout: 45_000 });
    const incompatible = await page.evaluate(() => window.__mgsiRender?.incompatible ?? []);
    if (incompatible.length) {
      throw new Error(`Export impossible : templates non compatibles MP4 (contrat renderAt(time)) : ${incompatible.join(", ")}.`);
    }

    const fps = task.fps || 30;
    const ffmpeg = spawn(
      process.env.FFMPEG_PATH || ffmpegStatic,
      [
        "-y", "-loglevel", "error",
        "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
        ...task.audio.inputs,
        "-filter_complex", `[0:v]scale=${task.output.width}:${task.output.height}:flags=lanczos,setsar=1[v]${task.audio.filter}`,
        "-map", "[v]", ...task.audio.map,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        ...task.audio.codec,
        "-t", String(task.frames / fps),
        "-movflags", "+faststart", out,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );
    let stderr = "";
    ffmpeg.stderr.on("data", (d) => (stderr += String(d)));
    const done = new Promise((resolve, reject) => {
      ffmpeg.on("error", reject);
      ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (${code}) : ${stderr.slice(-300)}`))));
    });
    let pipeError = null;
    ffmpeg.stdin.on("error", (e) => (pipeError = e));
    const write = async (buf) => {
      if (pipeError) throw pipeError;
      if (!ffmpeg.stdin.write(buf)) await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
    };

    // Capture rapide : appel direct à Chrome (CDP), zone fixe, encodage optimisé pour la vitesse.
    const box = await page.locator("[data-render-stage]").boundingBox();
    if (!box) throw new Error("Scène de rendu introuvable.");
    const cdp = await context.newCDPSession(page);
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 };
    const capture = async () => {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 90, clip, optimizeForSpeed: true });
      return Buffer.from(data, "base64");
    };
    let lastReport = Date.now();
    // Mesure : temps passé à calculer l'image (seek) et à la capturer (journaux CloudWatch).
    const timing = { seekMs: 0, shotMs: 0, startMs: Date.now() - started };
    for (let i = 0; i < task.frames; i += 1) {
      const a = Date.now();
      await page.evaluate((t) => window.__mgsiRender.seek(t), i / fps);
      const b = Date.now();
      const shot = await capture();
      timing.seekMs += b - a;
      timing.shotMs += Date.now() - b;
      await write(shot);
      if (Date.now() - lastReport > PROGRESS_EVERY_MS) {
        lastReport = Date.now();
        void report(task, { status: "running", framesDone: i + 1, frames: task.frames });
      }
    }
    ffmpeg.stdin.end();
    await done;
    await context.close();

    const size = (await stat(out)).size;
    // Lien de dépôt neuf demandé au Studio : celui de la tâche peut avoir expiré pendant le rendu
    // (Supabase auto-hébergé : 60 s par défaut).
    let target = task.upload;
    try {
      const res = await fetch(task.progressUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "uploading", framesDone: task.frames, frames: task.frames }),
      });
      const fresh = (await res.json().catch(() => null))?.upload;
      if (fresh && typeof fresh.url === "string" && /^https?:\/\//.test(fresh.url)) target = fresh;
    } catch {
      // Studio injoignable : on tente le lien initial.
    }
    const upload = await fetch(target.url, {
      method: target.method || "PUT",
      headers: { "content-type": "video/mp4", ...(target.headers || {}) },
      body: await readFile(out),
    });
    if (!upload.ok) throw new Error(`Dépôt du MP4 refusé (${upload.status}) : ${(await upload.text()).slice(0, 200)}`);

    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(JSON.stringify({ jobId: task.jobId, frames: task.frames, seconds, ...timing, perFrameMs: Math.round((timing.seekMs + timing.shotMs) / task.frames) }));
    await report(task, { status: "done", framesDone: task.frames, frames: task.frames, sizeBytes: size, seconds, timing });
    return { ok: true, jobId: task.jobId, sizeBytes: size };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await report(task, { status: "error", error: message.slice(0, 500) });
    return { ok: false, jobId: task.jobId, error: message };
  } finally {
    await browser?.close().catch(() => undefined);
    await rm(out, { force: true }).catch(() => undefined);
  }
}
