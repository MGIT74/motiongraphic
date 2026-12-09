import "server-only";
import { AwsClient } from "aws4fetch";

/**
 * Rendu sur AWS Lambda : le Studio prépare une tâche signée (URL de la page de rendu,
 * réglages ffmpeg, audio en URL signées, dépôt signé du MP4, URL de progression)
 * et l'envoie à la fonction en appel asynchrone. La fonction ne détient aucun secret.
 *
 * Variables du serveur :
 *   RENDER_LAMBDA_FUNCTION          nom (ou ARN) de la fonction, ex. motiongraphic-render
 *   RENDER_LAMBDA_REGION            région AWS, ex. eu-north-1
 *   RENDER_AWS_ACCESS_KEY_ID        clé d'un utilisateur IAM limité à lambda:InvokeFunction
 *   RENDER_AWS_SECRET_ACCESS_KEY
 *   RENDER_PUBLIC_URL (facultatif)  adresse publique du Studio, sinon NEXT_PUBLIC_SITE_URL
 *   RENDER_LAMBDA_ENDPOINT (tests)  point d'appel de remplacement (sans signature AWS)
 */

/** Tâche envoyée à la fonction (contrat v1, lu par render-lambda/index.mjs). */
export interface RenderTask {
  v: 1;
  /** full : toute la vidéo ; chunk : une plage d'images (segment muet) ; merge : assemblage + audio. */
  mode?: "full" | "chunk" | "merge";
  jobId: string;
  /** Page de rendu (absente en mode merge). */
  renderUrl?: string;
  /** Mode chunk : plage [start, end) et numéro du morceau. */
  range?: { start: number; end: number };
  chunk?: number;
  chunks?: number;
  /** Mode merge : liens de téléchargement des morceaux, dans l'ordre. */
  parts?: string[];
  progressUrl: string;
  frames: number;
  fps: number;
  viewport: { width: number; height: number; deviceScaleFactor: number };
  output: { width: number; height: number };
  audio: { inputs: string[]; filter: string; map: string[]; codec: string[] };
  upload: { url: string; method: "PUT"; headers: Record<string, string> };
}

interface LambdaConfig {
  fn: string;
  region: string;
  key?: string;
  secret?: string;
  endpoint?: string;
}

function lambdaConfig(): LambdaConfig | null {
  const endpoint = process.env.RENDER_LAMBDA_ENDPOINT;
  const fn = process.env.RENDER_LAMBDA_FUNCTION;
  if (endpoint) return { fn: fn || "local", region: process.env.RENDER_LAMBDA_REGION || "local", endpoint };
  const region = process.env.RENDER_LAMBDA_REGION;
  const key = process.env.RENDER_AWS_ACCESS_KEY_ID;
  const secret = process.env.RENDER_AWS_SECRET_ACCESS_KEY;
  if (!fn || !region || !key || !secret) return null;
  return { fn, region, key, secret };
}

/** Vrai si les exports partent sur AWS Lambda (sinon : rendu sur ce serveur). */
export function lambdaEnabled(): boolean {
  return lambdaConfig() !== null;
}

/** Envoie la tâche à la fonction (appel asynchrone : la réponse n'attend pas le rendu). */
export async function invokeRenderLambda(task: RenderTask): Promise<void> {
  const cfg = lambdaConfig();
  if (!cfg) throw new Error("Rendu Lambda non configuré.");
  const body = JSON.stringify(task);
  let res: Response;
  if (cfg.endpoint) {
    res = await fetch(cfg.endpoint, { method: "POST", headers: { "content-type": "application/json" }, body });
  } else {
    const aws = new AwsClient({ accessKeyId: cfg.key!, secretAccessKey: cfg.secret!, region: cfg.region, service: "lambda" });
    res = await aws.fetch(`https://lambda.${cfg.region}.amazonaws.com/2015-03-31/functions/${encodeURIComponent(cfg.fn)}/invocations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Amz-Invocation-Type": "Event" },
      body,
    });
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Lancement du rendu refusé par AWS Lambda (${res.status}) : ${text}`);
  }
}
