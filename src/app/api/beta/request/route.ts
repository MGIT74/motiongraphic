import { NextResponse } from "next/server";
import { corsHeaders, originAllowed, showcaseDb, submitterHash } from "@/lib/showcase/store";
import { validateBetaRequest } from "@/lib/beta/model";
import { rateLimited } from "@/lib/studio/mcp-scopes";

export const dynamic = "force-dynamic";

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

/**
 * POST /api/beta/request — demande d'accès à la bêta depuis motiongraphic.si.
 * Corps : { email, company, name?, website?, role?, team_size?, use_case?, source? }.
 * Une nouvelle demande avec le même email met à jour la précédente. La réponse est la
 * même que l'email soit nouveau, en attente ou déjà invité (rien n'est révélé).
 */
export async function POST(req: Request) {
  const headers = corsHeaders(req);
  const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers });
  if (!originAllowed(req)) return reply(403, { ok: false, error: "Origine non autorisée." });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { ok: false, error: "Requête invalide." });
  }
  // Champ piège invisible : un robot le remplit, un humain non. On répond « ok » sans rien enregistrer.
  if (typeof body.company_url === "string" && body.company_url.trim()) return reply(200, { ok: true });

  const who = submitterHash(req);
  if (rateLimited(`beta:${who}`, 5, 3600_000)) return reply(429, { ok: false, error: "Trop de demandes : réessayez dans une heure." });

  const v = validateBetaRequest(body);
  if (!v.ok) return reply(400, { ok: false, error: v.error });

  const db = await showcaseDb();
  if (!db) return reply(503, { ok: false, error: "Les inscriptions ouvrent très bientôt." });

  const { data: existing, error: readError } = await db.from("beta_requests").select("id, status").eq("email", v.value.email).maybeSingle();
  if (readError) return reply(503, { ok: false, error: "Les inscriptions ouvrent très bientôt." });
  const row = { ...v.value, submitter_hash: who, updated_at: new Date().toISOString() };
  if (!existing) {
    const { error } = await db.from("beta_requests").insert(row);
    if (error && String(error.code) !== "23505") return reply(503, { ok: false, error: "Enregistrement impossible pour le moment." });
  } else if (existing.status === "pending") {
    await db.from("beta_requests").update(row).eq("id", existing.id);
  }
  // Déjà invitée ou refusée : on ne change rien, et on ne le dit pas.
  return reply(201, { ok: true });
}
