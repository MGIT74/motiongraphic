import { NextResponse } from "next/server";
import { r2Config, publicVideoUrl } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import type { ShowcasePublicItem } from "@/lib/showcase/model";

export const dynamic = "force-dynamic";

const HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
};

/** GET /api/showcase — vidéos publiées de la galerie (MotionGraphic + communauté). */
export async function GET() {
  const r2 = r2Config();
  const db = await showcaseDb();
  if (!r2 || !db) return NextResponse.json({ ok: true, items: [] }, { headers: HEADERS });
  const query = (cols: string) =>
    db
      .from("showcase_items")
      .select(cols)
      .eq("status", "published")
      .order("sort_order", { ascending: false })
      .order("published_at", { ascending: false })
      .limit(200);
  const base = "id, source, video_key, post_url, author_handle, prompt_location, title, published_at";
  // prompt_text arrive avec la migration 0017 : sans elle, la liste reste servie.
  let { data, error } = await query(`${base}, prompt_text`);
  if (error) ({ data, error } = await query(base));
  if (error) return NextResponse.json({ ok: false, items: [] }, { status: 503, headers: HEADERS });
  const items: ShowcasePublicItem[] = (data ?? []).map((r: Record<string, string | null>) => ({
    id: r.id as string,
    source: r.source === "motiongraphic" ? "motiongraphic" : "community",
    video_url: publicVideoUrl(r2, r.video_key as string),
    post_url: r.post_url,
    author_handle: r.author_handle,
    prompt_location: (r.prompt_location as ShowcasePublicItem["prompt_location"]) ?? null,
    title: r.title,
    prompt_text: r.prompt_text ?? null,
    published_at: r.published_at,
  }));
  return NextResponse.json({ ok: true, items }, { headers: HEADERS });
}
