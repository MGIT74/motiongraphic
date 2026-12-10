import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { isPersonalEmail } from "@/lib/beta/model";

export const dynamic = "force-dynamic";

/** GET /api/admin/beta — demandes d'accès à la bêta (les plus récentes d'abord). */
export async function GET() {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  const { data, error } = (await p.adminClient.from("beta_requests").select("*").order("created_at", { ascending: false }).limit(1000)) as {
    data: unknown[] | null;
    error: unknown;
  };
  if (error) {
    return NextResponse.json({ ok: false, error: "Appliquez la migration 0020_beta_requests.sql pour recevoir les demandes de bêta." }, { status: 503 });
  }
  // L'empreinte du visiteur (anti-abus) ne sort pas du serveur.
  const items = ((data ?? []) as { email: string; submitter_hash?: string }[]).map((r) => {
    const item: Record<string, unknown> = { ...r, personal_email: isPersonalEmail(r.email) };
    delete item.submitter_hash;
    return item;
  });
  return NextResponse.json({ ok: true, items }, { headers: { "cache-control": "no-store" } });
}
