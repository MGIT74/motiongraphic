import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { copyObject, deleteObject, headObject, r2Config } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import { cleanAuthorName, cleanPromptText, publishedKey, STUDIO_SHOWCASE_MAX_BYTES } from "@/lib/showcase/model";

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

/**
 * PATCH { action?: publish | reject | unpublish | pin | unpin, title?, prompt_text?,
 *         made_with?: studio | claude, compare_with?: id | null, author_name?, remix_allowed?: false }
 */
export async function PATCH(req: Request, ctx: Ctx) {
  const l = await load(ctx);
  if ("error" in l) return l.error;
  const { principal, r2, db, row } = l;
  const b = ((await req.json().catch(() => ({}))) ?? {}) as {
    action?: string;
    title?: unknown;
    prompt_text?: unknown;
    made_with?: unknown;
    compare_with?: unknown;
    author_name?: unknown;
    remix_allowed?: unknown;
  };
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {};
  if (typeof b.title === "string") patch.title = b.title.trim().slice(0, 80) || null;
  if (typeof b.prompt_text === "string") patch.prompt_text = cleanPromptText(b.prompt_text);
  if (b.made_with === "studio" || b.made_with === "claude") patch.made_with = b.made_with;
  if (typeof b.author_name === "string") patch.author_name = cleanAuthorName(b.author_name);
  // L'accord « Utiliser ce modèle » appartient à l'auteur : l'admin peut seulement le retirer.
  if (b.remix_allowed === false) patch.remix_allowed = false;
  if (b.compare_with === null) patch.compare_with = null;
  else if (typeof b.compare_with === "string") {
    if (!/^[0-9a-f-]{36}$/.test(b.compare_with) || b.compare_with === row.id) {
      return NextResponse.json({ ok: false, error: "Vidéo de comparaison invalide." }, { status: 400 });
    }
    patch.compare_with = b.compare_with;
  }
  const edits = Object.keys(patch).length > 0;

  if (b.action === "publish") {
    let key: string = row.video_key;
    if (key.includes("/pending/")) {
      const head = await headObject(r2, key);
      if (!head || head.size <= 0 || head.size > STUDIO_SHOWCASE_MAX_BYTES) {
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
  } else if (!edits) {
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
