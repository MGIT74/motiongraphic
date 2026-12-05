import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { copyObject, deleteObject, headObject, r2Config } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import { cleanPromptText, publishedKey, SHOWCASE_MAX_BYTES } from "@/lib/showcase/model";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function load(ctx: Ctx) {
  const principal = await requireAdminPrincipal();
  if (!principal.ok) return { error: NextResponse.json({ ok: false, error: principal.reason }, { status: principal.status }) };
  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return { error: NextResponse.json({ ok: false, error: "R2 non configuré." }, { status: 503 }) };
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: NextResponse.json({ ok: false, error: "Identifiant invalide." }, { status: 400 }) };
  const { data: row } = await db.from("showcase_items").select("*").eq("id", id).maybeSingle();
  if (!row) return { error: NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 }) };
  return { principal, r2, db, row };
}

/** PATCH { action: publish | reject | unpublish | pin | unpin, title? } */
export async function PATCH(req: Request, ctx: Ctx) {
  const l = await load(ctx);
  if ("error" in l) return l.error;
  const { principal, r2, db, row } = l;
  const b = ((await req.json().catch(() => ({}))) ?? {}) as { action?: string; title?: unknown; prompt_text?: unknown };
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {};
  if (typeof b.title === "string") patch.title = b.title.trim().slice(0, 80) || null;
  if (typeof b.prompt_text === "string") patch.prompt_text = cleanPromptText(b.prompt_text);

  if (b.action === "publish") {
    let key: string = row.video_key;
    if (key.includes("/pending/")) {
      const head = await headObject(r2, key);
      if (!head || head.size <= 0 || head.size > SHOWCASE_MAX_BYTES) {
        return NextResponse.json({ ok: false, error: "Fichier vidéo absent ou invalide sur R2." }, { status: 409 });
      }
      const target = publishedKey(key);
      if (!(await copyObject(r2, key, target))) return NextResponse.json({ ok: false, error: "Copie R2 impossible." }, { status: 502 });
      await deleteObject(r2, key);
      key = target;
      patch.video_bytes = head.size;
    }
    Object.assign(patch, { status: "published", video_key: key, published_at: now, reviewed_at: now, reviewed_by: principal.userId });
  } else if (b.action === "reject") {
    Object.assign(patch, { status: "rejected", reviewed_at: now, reviewed_by: principal.userId });
  } else if (b.action === "unpublish") {
    Object.assign(patch, { status: "pending" });
  } else if (b.action === "pin" || b.action === "unpin") {
    patch.sort_order = b.action === "pin" ? 1 : 0;
  } else if (!("title" in patch) && !("prompt_text" in patch)) {
    return NextResponse.json({ ok: false, error: "Action inconnue." }, { status: 400 });
  }
  const { error } = await db.from("showcase_items").update(patch).eq("id", row.id);
  if (error) return NextResponse.json({ ok: false, error: `Supabase : ${error.message}` }, { status: 503 });
  return NextResponse.json({ ok: true });
}

/** DELETE — supprime la vidéo (R2) et la ligne. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const l = await load(ctx);
  if ("error" in l) return l.error;
  await deleteObject(l.r2, l.row.video_key);
  await l.db.from("showcase_items").delete().eq("id", l.row.id);
  return NextResponse.json({ ok: true });
}
