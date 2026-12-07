import { NextResponse } from "next/server";
import { readSiteSettings } from "@/lib/showcase/site-settings";

export const dynamic = "force-dynamic";

/** GET /api/site-settings — réglages publics de la vitrine (mode de la page d'accueil). */
export async function GET() {
  const s = await readSiteSettings();
  return NextResponse.json(
    { ok: true, home_mode: s.home_mode, hidden_presets: s.hidden_presets },
    { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=15, s-maxage=15" } }
  );
}
