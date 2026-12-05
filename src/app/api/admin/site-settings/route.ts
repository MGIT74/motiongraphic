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

/** PUT { home_mode: "maintenance" | "gallery" } */
export async function PUT(req: Request) {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  const b = ((await req.json().catch(() => ({}))) ?? {}) as { home_mode?: unknown };
  if (b.home_mode !== "maintenance" && b.home_mode !== "gallery") return NextResponse.json({ ok: false, error: "Mode inconnu." }, { status: 400 });
  const saved = await writeSiteSettings(b.home_mode);
  if (!saved) return NextResponse.json({ ok: false, error: "Enregistrement impossible (R2 non configuré ?)." }, { status: 503 });
  return NextResponse.json({ ok: true, ...saved });
}
