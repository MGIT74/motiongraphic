import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { readSiteSettings, writeSiteSettings } from "@/lib/showcase/site-settings";
import { r2Config } from "@/lib/showcase/r2";

export const dynamic = "force-dynamic";

export async function GET() {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  return NextResponse.json({ ok: true, configured: !!r2Config(), ...(await readSiteSettings()) }, { headers: { "cache-control": "no-store" } });
}

/** PUT { home_mode?: "maintenance" | "gallery", hidden_presets?: string[] } */
export async function PUT(req: Request) {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  const b = ((await req.json().catch(() => ({}))) ?? {}) as { home_mode?: unknown; hidden_presets?: unknown };
  if (b.home_mode !== undefined && b.home_mode !== "maintenance" && b.home_mode !== "gallery") return NextResponse.json({ ok: false, error: "Mode inconnu." }, { status: 400 });
  if (b.home_mode === undefined && b.hidden_presets === undefined) return NextResponse.json({ ok: false, error: "Rien à enregistrer." }, { status: 400 });
  if (b.hidden_presets !== undefined && !Array.isArray(b.hidden_presets)) return NextResponse.json({ ok: false, error: "hidden_presets : liste attendue." }, { status: 400 });
  const saved = await writeSiteSettings({ home_mode: b.home_mode as "maintenance" | "gallery" | undefined, hidden_presets: b.hidden_presets });
  if (!saved) return NextResponse.json({ ok: false, error: "Enregistrement impossible (R2 non configuré ?)." }, { status: 503 });
  return NextResponse.json({ ok: true, ...saved });
}
