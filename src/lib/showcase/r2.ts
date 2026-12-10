import "server-only";
import { AwsClient } from "aws4fetch";

/**
 * Cloudflare R2 (API S3) pour les vidéos de la galerie publique.
 * Variables (XCloud) : R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
 * R2_BUCKET, R2_PUBLIC_URL (domaine public du bucket, ex. https://media.motiongraphic.si).
 */
export interface R2Config {
  endpoint: string;
  bucket: string;
  publicUrl: string;
  client: AwsClient;
}

export function r2Config(): R2Config | null {
  const account = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const publicUrl = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!account || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) return null;
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !/^https:\/\//.test(publicUrl)) return null;
  return {
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    bucket,
    publicUrl,
    client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }),
  };
}

const objectUrl = (c: R2Config, key: string) => `${c.endpoint}/${c.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

/** URL signée (durée courte) : le navigateur envoie le fichier directement à R2. */
export async function presignPut(c: R2Config, key: string, contentType: string, expires = 900): Promise<string> {
  const req = await c.client.sign(new Request(`${objectUrl(c, key)}?X-Amz-Expires=${expires}`, { method: "PUT", headers: { "content-type": contentType } }), {
    aws: { signQuery: true, allHeaders: true },
  });
  return req.url;
}

/** URL signée de lecture (aperçu des vidéos en attente, côté admin). */
export async function presignGet(c: R2Config, key: string, expires = 3600): Promise<string> {
  const req = await c.client.sign(new Request(`${objectUrl(c, key)}?X-Amz-Expires=${expires}`, { method: "GET" }), { aws: { signQuery: true } });
  return req.url;
}

export async function headObject(c: R2Config, key: string): Promise<{ size: number; type: string } | null> {
  const res = await c.client.fetch(objectUrl(c, key), { method: "HEAD" });
  if (!res.ok) return null;
  return { size: Number(res.headers.get("content-length") ?? 0), type: res.headers.get("content-type") ?? "" };
}

export async function copyObject(c: R2Config, from: string, to: string): Promise<boolean> {
  const res = await c.client.fetch(objectUrl(c, to), {
    method: "PUT",
    headers: { "x-amz-copy-source": `/${c.bucket}/${from}`, "x-amz-metadata-directive": "COPY" },
  });
  return res.ok;
}

export async function deleteObject(c: R2Config, key: string): Promise<void> {
  await c.client.fetch(objectUrl(c, key), { method: "DELETE" }).catch(() => undefined);
}

export async function getText(c: R2Config, key: string): Promise<string | null> {
  const res = await c.client.fetch(objectUrl(c, key), { method: "GET" });
  return res.ok ? res.text() : null;
}

export async function putText(c: R2Config, key: string, body: string, type = "application/json"): Promise<boolean> {
  const res = await c.client.fetch(objectUrl(c, key), { method: "PUT", headers: { "content-type": type }, body });
  return res.ok;
}

/** Envoi direct d'un fichier depuis le serveur (exports du Studio publiés dans la galerie). */
export async function putBytes(c: R2Config, key: string, body: ArrayBuffer, type: string): Promise<{ ok: true } | { ok: false; detail: string }> {
  try {
    // Signature à part, puis envoi avec le corps en octets : fetch annonce alors sa taille
    // (Content-Length). Un Request signé renvoyé tel quel part en flux, que R2 refuse (411).
    const signed = await c.client.sign(objectUrl(c, key), { method: "PUT", headers: { "content-type": type }, body });
    const res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: new Uint8Array(body) });
    if (res.ok) return { ok: true };
    const text = (await res.text().catch(() => "")).replace(/\s+/g, " ");
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
    return { ok: false, detail: `R2 ${res.status}${code ? ` ${code}` : ""}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message.slice(0, 120) : "erreur réseau" };
  }
}

export const publicVideoUrl = (c: R2Config, key: string) => `${c.publicUrl}/${key}`;
