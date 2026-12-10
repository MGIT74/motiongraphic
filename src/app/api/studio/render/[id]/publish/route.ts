import { NextResponse, type NextRequest } from "next/server";
import { getRender } from "@/lib/render/engine";
import { adminSupabase } from "@/lib/render/server-projects";
import { deleteObject, putBytes, r2Config } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import { cleanAuthorName, cleanPromptText, parsePostUrl, pendingKey, POST_URL_ERROR, STUDIO_SHOWCASE_MAX_BYTES } from "@/lib/showcase/model";
import { authorizeRender } from "../../auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "studio-renders";

/**
 * POST /api/studio/render/<id>/publish — publie un export du Studio dans la galerie de
 * motiongraphic.si (badge « Studio + Claude », vérifié : la vidéo vient de notre rendu).
 * Corps : { title?, prompt_text?, author_name?, post_url?, rights: true, remix_allowed? }.
 * La vidéo part en modération (« en attente ») ; rien n'est visible avant validation.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });
  const auth = await authorizeRender(request);
  if (!auth.ok) return fail(auth.status, auth.message);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(400, "Export invalide.");

  const job = await getRender(id);
  if (!job || (auth.userId && job.userId !== auth.userId)) return fail(404, "Export introuvable.");
  if (job.status !== "done" || !job.storagePath) return fail(409, "L'export doit être terminé avant d'être publié.");

  const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  if (body.rights !== true) return fail(400, "Confirmez que la vidéo est la vôtre et que vous acceptez sa publication.");
  const post = body.post_url ? parsePostUrl(body.post_url) : null;
  if (body.post_url && !post) return fail(400, POST_URL_ERROR);
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 80) : null;

  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return fail(503, "La galerie n'est pas encore ouverte.");

  // 10 publications par jour et par compte (le propriétaire n'est pas limité).
  if (job.userId !== process.env.MCP_USER_ID) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count, error } = await db.from("showcase_items").select("id", { count: "exact", head: true }).eq("user_id", job.userId).gte("created_at", since);
    if (error) return fail(503, "La galerie doit être mise à jour (migration 0019) avant de publier depuis le Studio.");
    if ((count ?? 0) >= 10) return fail(429, "Limite atteinte : 10 publications par jour.");
  }

  // Nom affiché : celui saisi, sinon le nom du profil.
  let authorName = cleanAuthorName(body.author_name);
  if (!authorName) {
    const { data: profile } = await db.from("profiles").select("display_name").eq("id", job.userId).maybeSingle();
    authorName = cleanAuthorName((profile as { display_name?: string } | null)?.display_name);
  }

  // Copie du MP4 exporté (stockage du Studio) vers la galerie (R2), en attente de validation.
  const storage = await adminSupabase();
  const { data: file, error: dlError } = await storage.storage.from(BUCKET).download(job.storagePath);
  if (dlError || !file) return fail(410, "Le fichier de cet export n'est plus disponible : relancez l'export.");
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength <= 0 || bytes.byteLength > STUDIO_SHOWCASE_MAX_BYTES) return fail(413, "Vidéo trop lourde pour la galerie (100 Mo maximum).");

  const itemId = crypto.randomUUID();
  const key = pendingKey(itemId, "video/mp4");
  const sent = await putBytes(r2, key, bytes, "video/mp4");
  if (!sent.ok) {
    console.error(`[galerie] envoi R2 refusé (${bytes.byteLength} octets) : ${sent.detail}`);
    return fail(502, `Envoi vers la galerie impossible pour le moment (${sent.detail}).`);
  }

  const { error } = await db.from("showcase_items").insert({
    id: itemId,
    source: "community",
    status: "pending",
    made_with: "studio",
    user_id: job.userId,
    project_id: job.projectId,
    render_id: job.id,
    title,
    author_name: authorName,
    post_url: post?.url ?? null,
    post_platform: post?.platform ?? null,
    author_handle: post?.handle ?? null,
    prompt_text: cleanPromptText(body.prompt_text),
    video_key: key,
    video_bytes: bytes.byteLength,
    rights_confirmed: true,
    remix_allowed: body.remix_allowed === true,
  });
  if (error) {
    await deleteObject(r2, key);
    if (String(error.code) === "23505") return fail(409, "Cet export est déjà dans la galerie (ou en cours de validation).");
    if (/made_with|render_id|user_id|author_name|remix_allowed/.test(String(error.message))) {
      return fail(503, "La galerie doit être mise à jour (migration 0019) avant de publier depuis le Studio.");
    }
    return fail(503, "Enregistrement impossible pour le moment.");
  }
  return NextResponse.json({ ok: true, id: itemId, status: "pending" }, { status: 201 });
}
