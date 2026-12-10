import { NextRequest, NextResponse } from "next/server";
import { inviteUser, requireAdminPrincipal } from "@/lib/admin/users-store";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/beta/<id> — { action?: "invite" | "decline" | "reopen", note? }.
 * « invite » envoie l'invitation par email (système de comptes 0009, rôle utilisateur).
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ ok: false, error: "Demande invalide." }, { status: 400 });
  const body = ((await req.json().catch(() => ({}))) ?? {}) as { action?: string; note?: unknown };

  type Res = { data: unknown; error: unknown };
  const { data: row, error } = (await p.adminClient.from("beta_requests").select("id, email, status").eq("id", id).maybeSingle()) as Res;
  if (error || !row) return NextResponse.json({ ok: false, error: "Demande introuvable." }, { status: 404 });
  const request = row as { id: string; email: string; status: string };

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.note === "string") patch.admin_note = body.note.trim().slice(0, 1000) || null;

  if (body.action === "invite") {
    const outcome = await inviteUser(p.adminClient, p.userId, request.email, "user");
    if (!outcome.ok) return NextResponse.json({ ok: false, error: outcome.reason ?? "Invitation impossible." }, { status: outcome.status });
    Object.assign(patch, { status: "invited", invited_at: new Date().toISOString(), decided_by: p.userId });
  } else if (body.action === "decline") {
    Object.assign(patch, { status: "declined", decided_by: p.userId });
  } else if (body.action === "reopen") {
    Object.assign(patch, { status: "pending", decided_by: null });
  } else if (body.action !== undefined) {
    return NextResponse.json({ ok: false, error: "Action inconnue." }, { status: 400 });
  }

  const { error: upError } = (await p.adminClient.from("beta_requests").update(patch).eq("id", id)) as Res;
  if (upError) return NextResponse.json({ ok: false, error: "Enregistrement impossible." }, { status: 503 });
  return NextResponse.json({ ok: true, status: patch.status ?? request.status });
}
