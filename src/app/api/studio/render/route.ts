import { NextResponse, type NextRequest } from "next/server";
import { RenderForbiddenError, rememberBaseUrl, startRender } from "@/lib/render/engine";
import { checkUserRenderLimits } from "@/lib/render/user-limits";
import { normalizeExportOptions } from "@/lib/render/limits";
import { authorizeRender, requestOrigin } from "./auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lance le rendu MP4 d'un projet : POST { project_id, fps?: 30 | 60, resolution?: "1080p" | "4k" } → { render_id }. */
export async function POST(request: NextRequest) {
  const auth = await authorizeRender(request);
  if (!auth.ok) return NextResponse.json({ error: auth.message }, { status: auth.status });
  rememberBaseUrl(requestOrigin(request));
  const body = (await request.json().catch(() => ({}))) as { project_id?: unknown; fps?: unknown; resolution?: unknown };
  if (typeof body.project_id !== "string" || !body.project_id) {
    return NextResponse.json({ error: "project_id requis." }, { status: 400 });
  }
  const limit = await checkUserRenderLimits(auth.userId);
  if (!limit.ok) return NextResponse.json({ error: limit.message, code: "RENDER_LIMIT" }, { status: 429 });
  try {
    const job = await startRender(body.project_id, normalizeExportOptions(body), auth.userId || undefined);
    return NextResponse.json({ render_id: job.id, status: job.status, frames: job.frames }, { status: 202 });
  } catch (error) {
    const status = error instanceof RenderForbiddenError ? 403 : 400;
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status });
  }
}
