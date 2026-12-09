import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { r2Config, presignPut } from "@/lib/showcase/r2";
import { corsHeaders, originAllowed, showcaseDb, submitterHash } from "@/lib/showcase/store";
import { pendingKey, validateSubmission } from "@/lib/showcase/model";
import { rateLimited } from "@/lib/studio/mcp-scopes";

export const dynamic = "force-dynamic";

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

/**
 * POST /api/showcase/submit — soumission d'une vidéo par un visiteur du site.
 * Crée une ligne « uploading » et renvoie une URL signée (15 min) : le navigateur
 * envoie le fichier directement à R2, puis appelle /api/showcase/complete.
 */
export async function POST(req: Request) {
  const headers = corsHeaders(req);
  const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });
  if (!originAllowed(req)) return fail(403, "Origine non autorisée.");
  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return fail(503, "Les envois ouvrent très bientôt.");

  const who = submitterHash(req);
  if (rateLimited(`showcase:${who}`, 5, 3600_000)) return fail(429, "Trop d'envois : réessayez dans une heure.");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "Requête invalide.");
  }
  const v = validateSubmission(body);
  if (!v.ok) return fail(400, v.error);

  // Limite durable : 10 soumissions par jour et par visiteur.
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await db.from("showcase_items").select("id", { count: "exact", head: true }).eq("submitter_hash", who).gte("created_at", since);
  if ((count ?? 0) >= 10) return fail(429, "Limite quotidienne atteinte.");

  const id = randomUUID();
  const key = pendingKey(id, v.value.type);
  const row: Record<string, unknown> = {
    id,
    source: "community",
    status: "uploading",
    post_url: v.value.post_url,
    author_handle: v.value.handle,
    // Envoi depuis le site public : fait avec Claude seul (le badge Studio est réservé aux exports du Studio).
    made_with: "claude",
    post_platform: v.value.platform,
    prompt_location: v.value.prompt_location,
    video_key: key,
    video_bytes: v.value.size,
    rights_confirmed: true,
    submitter_hash: who,
    ...(v.value.prompt_text ? { prompt_text: v.value.prompt_text } : {}),
  };
  let { error } = await db.from("showcase_items").insert(row);
  // Migration 0019 absente : sans réseau ni type (seuls les liens X passent alors l'ancienne contrainte).
  if (error && /made_with|post_platform/.test(String(error.message))) {
    delete row.made_with;
    delete row.post_platform;
    ({ error } = await db.from("showcase_items").insert(row));
  }
  // Migration 0017 absente : on enregistre sans le texte du prompt.
  if (error && row.prompt_text && /prompt_text/.test(String(error.message))) {
    delete row.prompt_text;
    ({ error } = await db.from("showcase_items").insert(row));
  }
  if (error) {
    if (String(error.code) === "23505") return fail(409, "Ce post a déjà été soumis.");
    return fail(503, "Enregistrement impossible pour le moment.");
  }
  const uploadUrl = await presignPut(r2, key, v.value.type);
  return NextResponse.json({ ok: true, id, upload_url: uploadUrl, content_type: v.value.type }, { headers });
}
