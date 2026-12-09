import { NextResponse, type NextRequest } from "next/server";
import { applyLambdaProgress } from "@/lib/render/engine";
import { verifyRenderToken } from "@/lib/render/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Progression d'un rendu AWS Lambda (lien signé propre à ce rendu, fourni dans la tâche). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!verifyRenderToken("progress", id, request.nextUrl.searchParams.get("k"))) {
    return NextResponse.json({ error: "Lien invalide." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Corps invalide." }, { status: 400 });
  const result = await applyLambdaProgress(id, body);
  if (result && typeof result === "object") return NextResponse.json({ ok: true, ...result });
  return NextResponse.json({ ok: result }, { status: result ? 200 : 409 });
}
