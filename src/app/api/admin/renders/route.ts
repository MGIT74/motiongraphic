import { NextResponse } from "next/server";
import { requireAdminPrincipal } from "@/lib/admin/users-store";
import { renderQueueSnapshot } from "@/lib/render/engine";
import { adminSupabase } from "@/lib/render/server-projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Prix AWS Lambda (x86, par Go-seconde) et mémoire de la fonction de rendu : coût ESTIMÉ. */
const PRICE_PER_GB_SECOND = 0.0000166667;
const LAMBDA_MEMORY_GB = 3008 / 1024;

type Row = {
  id: string;
  user_id: string;
  project_id: string;
  status: string;
  fps: number | null;
  created_at: string;
  updated_at: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  video_seconds?: number | null;
  machine_seconds?: number | null;
  error: string | null;
};

function summarize(rows: Row[]) {
  const done = rows.filter((r) => r.status === "done");
  const durations = done
    .map((r) => {
      const start = Date.parse(r.started_at ?? r.created_at);
      const end = Date.parse(r.finished_at ?? r.updated_at ?? "");
      return Number.isFinite(start) && Number.isFinite(end) && end > start ? (end - start) / 1000 : null;
    })
    .filter((v): v is number => v !== null);
  const waits = rows
    .map((r) => (r.started_at ? (Date.parse(r.started_at) - Date.parse(r.created_at)) / 1000 : null))
    .filter((v): v is number => v !== null && v >= 0);
  const machineSeconds = rows.reduce((a, r) => a + Number(r.machine_seconds ?? 0), 0);
  return {
    total: rows.length,
    done: done.length,
    errors: rows.filter((r) => r.status === "error").length,
    users: new Set(rows.map((r) => r.user_id)).size,
    videoSeconds: Math.round(rows.reduce((a, r) => a + Number(r.video_seconds ?? 0), 0)),
    avgRenderSeconds: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    avgWaitSeconds: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
    maxWaitSeconds: waits.length ? Math.round(Math.max(...waits)) : null,
    machineSeconds: Math.round(machineSeconds),
    costUsd: Math.round(machineSeconds * LAMBDA_MEMORY_GB * PRICE_PER_GB_SECOND * 100) / 100,
  };
}

/** Suivi des exports : file en direct + statistiques 24 h / 7 jours + derniers exports. */
export async function GET() {
  const p = await requireAdminPrincipal();
  if (!p.ok) return NextResponse.json({ ok: false, error: p.reason }, { status: p.status });
  const live = renderQueueSnapshot();
  let rows: Row[] = [];
  let tracking = true;
  let names: Record<string, string> = {};
  try {
    const client = await adminSupabase();
    const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    const res = await client.from("studio_renders").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(2000);
    rows = (res.data ?? []) as Row[];
    tracking = rows.length === 0 || "machine_seconds" in rows[0];
    const ids = [...new Set([...rows.slice(0, 30).map((r) => r.user_id), ...live.live.map((j) => j.userId)])];
    if (ids.length) {
      const { data: profiles } = await client.from("profiles").select("id, display_name").in("id", ids);
      names = Object.fromEntries(((profiles ?? []) as { id: string; display_name: string | null }[]).map((pr) => [pr.id, pr.display_name ?? ""]));
    }
  } catch {
    // Base indisponible : on montre au moins la file en direct.
  }
  const day = Date.now() - 24 * 3600_000;
  return NextResponse.json(
    {
      ok: true,
      tracking,
      queue: { ...live, live: live.live.map((j) => ({ ...j, userName: names[j.userId] || null })) },
      day: summarize(rows.filter((r) => Date.parse(r.created_at) >= day)),
      week: summarize(rows),
      recent: rows.slice(0, 30).map((r) => ({
        id: r.id,
        user: names[r.user_id] || r.user_id.slice(0, 8),
        status: r.status,
        fps: r.fps ?? 30,
        createdAt: r.created_at,
        videoSeconds: r.video_seconds ?? null,
        renderSeconds:
          r.status === "done" && (r.finished_at ?? r.updated_at)
            ? Math.round((Date.parse((r.finished_at ?? r.updated_at) as string) - Date.parse(r.started_at ?? r.created_at)) / 1000)
            : null,
        waitSeconds: r.started_at ? Math.round((Date.parse(r.started_at) - Date.parse(r.created_at)) / 1000) : null,
        error: r.error,
      })),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
