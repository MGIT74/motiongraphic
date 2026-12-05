import { NextResponse } from "next/server";
import { deleteObject, headObject, r2Config } from "@/lib/showcase/r2";
import { corsHeaders, originAllowed, showcaseDb, submitterHash } from "@/lib/showcase/store";
import { SHOWCASE_MAX_BYTES, SHOWCASE_TYPES } from "@/lib/showcase/model";

export const dynamic = "force-dynamic";

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

/** POST /api/showcase/complete { id } — vérifie le fichier envoyé à R2 et passe la soumission « en attente de validation ». */
export async function POST(req: Request) {
  const headers = corsHeaders(req);
  const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });
  if (!originAllowed(req)) return fail(403, "Origine non autorisée.");
  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return fail(503, "Service indisponible.");
  let id = "";
  try {
    id = String(((await req.json()) as { id?: unknown }).id ?? "");
  } catch {
    return fail(400, "Requête invalide.");
  }
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(400, "Identifiant invalide.");

  const { data: row } = await db
    .from("showcase_items")
    .select("id, status, video_key, submitter_hash")
    .eq("id", id)
    .maybeSingle();
  // Seul le visiteur qui a créé la soumission peut la finaliser.
  if (!row || row.status !== "uploading" || row.submitter_hash !== submitterHash(req)) return fail(404, "Soumission introuvable.");

  const head = await headObject(r2, row.video_key);
  const okType = head && Object.keys(SHOWCASE_TYPES).includes(head.type.split(";")[0].trim());
  if (!head || !okType || head.size <= 0 || head.size > SHOWCASE_MAX_BYTES) {
    await deleteObject(r2, row.video_key);
    await db.from("showcase_items").delete().eq("id", id);
    return fail(400, "Vidéo non reçue ou invalide (MP4/WebM, 25 Mo maximum).");
  }
  await db.from("showcase_items").update({ status: "pending", video_bytes: head.size }).eq("id", id);
  return NextResponse.json({ ok: true }, { headers });
}
