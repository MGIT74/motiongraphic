import { NextResponse } from "next/server";
import { r2Config, publicVideoUrl } from "@/lib/showcase/r2";
import { showcaseDb } from "@/lib/showcase/store";
import type { ShowcasePublicItem } from "@/lib/showcase/model";

export const dynamic = "force-dynamic";

const HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
};

/**
 * GET /api/showcase — vidéos publiées de la galerie (MotionGraphic + communauté).
 * made_with : « studio » (publiée depuis le Studio MotionGraphic + Claude, vérifié) ou « claude » (Claude seul) ;
 * compare_with : l'autre vidéo d'une comparaison « même prompt, deux résultats ».
 */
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
  // Colonnes des migrations 0017 (prompt) et 0019 (Studio / Claude seul) : sans elles, la liste reste servie.
  const v19 = "made_with, post_platform, author_name, compare_with, remix_allowed";
  let { data, error } = await query(`${base}, prompt_text, ${v19}`);
  if (error) ({ data, error } = await query(`${base}, prompt_text`));
  if (error) ({ data, error } = await query(base));
  if (error) return NextResponse.json({ ok: false, items: [] }, { status: 503, headers: HEADERS });
  const items: ShowcasePublicItem[] = (data ?? []).map((r: Record<string, string | boolean | null>) => ({
    id: r.id as string,
    source: r.source === "motiongraphic" ? "motiongraphic" : "community",
    made_with: r.made_with === "studio" || (r.made_with === undefined && r.source === "motiongraphic") ? "studio" : "claude",
    post_platform: (r.post_platform as ShowcasePublicItem["post_platform"]) ?? (r.post_url ? "x" : null),
    author_name: (r.author_name as string | null) ?? null,
    compare_with: (r.compare_with as string | null) ?? null,
    remix_allowed: r.remix_allowed === true,
    video_url: publicVideoUrl(r2, r.video_key as string),
    post_url: r.post_url as string | null,
    author_handle: r.author_handle as string | null,
    prompt_location: (r.prompt_location as ShowcasePublicItem["prompt_location"]) ?? null,
    title: r.title as string | null,
    prompt_text: (r.prompt_text as string | null) ?? null,
    published_at: r.published_at as string | null,
  }));
  return NextResponse.json({ ok: true, items }, { headers: HEADERS });
}
