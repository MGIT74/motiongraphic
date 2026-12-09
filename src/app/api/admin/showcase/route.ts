import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { deleteObject, presignGet, presignPut, publicVideoUrl, r2Config } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import { cleanPromptText, parsePostUrl, pendingKey, POST_URL_ERROR, SHOWCASE_MAX_BYTES, SHOWCASE_TYPES, type ShowcaseType } from "@/lib/showcase/model";

export const dynamic = "force-dynamic";

async function guard() {
  const principal = await requireAdminPrincipal();
  if (!principal.ok) return { error: NextResponse.json({ ok: false, error: principal.reason }, { status: principal.status }) };
  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return { error: NextResponse.json({ ok: false, error: "R2 non configuré (variables R2_* dans XCloud)." }, { status: 503 }) };
  return { principal, r2, db };
}

/** GET /api/admin/showcase — toutes les vidéos (en attente, publiées, refusées) avec un lien d'aperçu. */
export async function GET() {
  const g = await guard();
  if ("error" in g) return g.error;
  const { r2, db } = g;
  // Envois abandonnés (> 24 h sans fichier) : nettoyage.
  const stale = new Date(Date.now() - 86_400_000).toISOString();
  const { data: old } = await db.from("showcase_items").select("id, video_key").eq("status", "uploading").lt("created_at", stale);
  for (const o of old ?? []) {
    await deleteObject(r2, o.video_key);
    await db.from("showcase_items").delete().eq("id", o.id);
  }
  const { data, error } = await db
    .from("showcase_items")
    .select("*")
    .neq("status", "uploading")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) return NextResponse.json({ ok: false, error: `Supabase : ${error.message} (migration 0016 appliquée ?)` }, { status: 503 });
  const items = await Promise.all(
    (data ?? []).map(async (r: { video_key: string; status: string }) => ({
      ...r,
      preview_url: r.status === "published" && !r.video_key.includes("/pending/") ? publicVideoUrl(r2, r.video_key) : await presignGet(r2, r.video_key),
    }))
  );
  return NextResponse.json({ ok: true, items }, { headers: { "cache-control": "no-store" } });
}

/** POST /api/admin/showcase — ajoute une vidéo MotionGraphic : renvoie l'URL d'envoi (puis PATCH publish). */
export async function POST(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  const { r2, db } = g;
  const b = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const type = String(b.type ?? "") as ShowcaseType;
  const size = Number(b.size);
  if (!(type in SHOWCASE_TYPES)) return NextResponse.json({ ok: false, error: "MP4 ou WebM uniquement." }, { status: 400 });
  if (!(size > 0 && size <= SHOWCASE_MAX_BYTES)) return NextResponse.json({ ok: false, error: "25 Mo maximum." }, { status: 400 });
  const post = b.post_url ? parsePostUrl(b.post_url) : null;
  if (b.post_url && !post) return NextResponse.json({ ok: false, error: POST_URL_ERROR }, { status: 400 });
  const madeWith = b.made_with === "claude" ? "claude" : "studio";
  const title = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, 80) : null;
  const promptText = cleanPromptText(b.prompt_text);
  const id = randomUUID();
  const key = pendingKey(id, type);
  const row: Record<string, unknown> = {
    id,
    source: "motiongraphic",
    status: "uploading",
    post_url: post?.url ?? null,
    author_handle: post?.handle ?? null,
    title,
    video_key: key,
    video_bytes: size,
    rights_confirmed: true,
    made_with: madeWith,
    post_platform: post?.platform ?? null,
    ...(promptText ? { prompt_text: promptText } : {}),
  };
  let { error } = await db.from("showcase_items").insert(row);
  if (error && /made_with|post_platform/.test(String(error.message))) {
    delete row.made_with;
    delete row.post_platform;
    ({ error } = await db.from("showcase_items").insert(row));
  }
  if (error) return NextResponse.json({ ok: false, error: `Supabase : ${error.message}` }, { status: 503 });
  return NextResponse.json({ ok: true, id, upload_url: await presignPut(r2, key, type), content_type: type });
}
