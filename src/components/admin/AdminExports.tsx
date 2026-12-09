"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

type Summary = {
  total: number;
  done: number;
  errors: number;
  users: number;
  videoSeconds: number;
  avgRenderSeconds: number | null;
  avgWaitSeconds: number | null;
  maxWaitSeconds: number | null;
  machineSeconds: number;
  costUsd: number;
};

type LiveJob = {
  id: string;
  userName: string | null;
  userId: string;
  status: string;
  queued: boolean;
  position: number | null;
  waitSeconds: number | null;
  progress: number;
  machines: number;
  busy: number;
  videoSeconds: number | null;
  fps: number;
};

type Data = {
  ok: boolean;
  error?: string;
  tracking: boolean;
  queue: { capacity: number; busy: number; queued: number; live: LiveJob[] };
  day: Summary;
  week: Summary;
  recent: {
    id: string;
    user: string;
    status: string;
    fps: number;
    createdAt: string;
    videoSeconds: number | null;
    renderSeconds: number | null;
    waitSeconds: number | null;
    error: string | null;
  }[];
};

const dur = (s: number | null | undefined) => {
  if (s === null || s === undefined) return "—";
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${String(Math.round(s % 60)).padStart(2, "0")}`;
};

const STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: "Terminé", cls: "text-emerald-300" },
  error: { label: "Échec", cls: "text-red-300" },
  running: { label: "En cours", cls: "text-accent" },
  pending: { label: "En attente", cls: "text-amber-200" },
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-elevated px-4 py-3" title={hint}>
      <p className="text-[11px] text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold text-ink">{value}</p>
    </div>
  );
}

function SummaryBlock({ title, s }: { title: string; s: Summary }) {
  return (
    <section className="admin-panel p-5">
      <h2 className="font-bold text-ink">{title}</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Exports" value={String(s.total)} hint={`${s.done} terminés, ${s.errors} échecs`} />
        <Stat label="Taux de réussite" value={s.total ? `${Math.round((s.done / s.total) * 100)} %` : "—"} />
        <Stat label="Utilisateurs" value={String(s.users)} />
        <Stat label="Vidéo exportée" value={dur(s.videoSeconds)} hint="Durée totale des vidéos (base de facturation)" />
        <Stat label="Durée moyenne d'un export" value={dur(s.avgRenderSeconds)} />
        <Stat label="Attente moyenne" value={dur(s.avgWaitSeconds)} hint="Temps passé en file avant le lancement" />
        <Stat label="Attente la plus longue" value={dur(s.maxWaitSeconds)} />
        <Stat label="Coût AWS estimé" value={`${s.costUsd.toFixed(2)} $`} hint={`${Math.round(s.machineSeconds / 60)} min de temps-machine`} />
      </div>
    </section>
  );
}

/** Suivi des exports MP4 : file en direct, statistiques et coût AWS estimé. */
export default function AdminExports() {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/admin/renders", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: Data) => {
          if (!alive) return;
          if (!j.ok) setMsg(j.error ?? "Lecture impossible.");
          else {
            setData(j);
            setMsg(null);
          }
        })
        .catch(() => alive && setMsg("Lecture impossible."));
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (!data) {
    return (
      <div className="mt-10 flex items-center gap-2 text-sm text-muted">
        {msg ?? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Chargement…
          </>
        )}
      </div>
    );
  }

  const { queue } = data;
  const load = Math.min(100, Math.round((queue.busy / queue.capacity) * 100));
  return (
    <div className="mt-8 space-y-6">
      {!data.tracking ? (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          La migration <code>0018_studio_renders_suivi.sql</code> n&apos;est pas encore appliquée : les temps d&apos;attente, la durée vidéo et
          le coût ne sont pas enregistrés. La file d&apos;attente fonctionne déjà.
        </p>
      ) : null}

      <section className="admin-panel p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-bold text-ink">En direct</h2>
          <p className="text-xs text-muted">Actualisé toutes les 5 s</p>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Machines occupées" value={`${queue.busy} / ${queue.capacity}`} hint="Capacité = RENDER_LAMBDA_CAPACITY (quota AWS)" />
          <Stat label="Charge" value={`${load} %`} />
          <Stat label="Exports en cours" value={String(queue.live.filter((j) => !j.queued).length)} />
          <Stat label="En file d'attente" value={String(queue.queued)} />
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-elevated">
          <div className={`h-full ${load >= 90 ? "bg-amber-400" : "bg-accent"}`} style={{ width: `${load}%` }} />
        </div>
        {queue.live.length ? (
          <table className="mt-5 w-full text-left text-sm">
            <thead className="text-[11px] text-muted">
              <tr>
                <th className="py-2 font-medium">Utilisateur</th>
                <th className="font-medium">État</th>
                <th className="font-medium">Vidéo</th>
                <th className="font-medium">Machines</th>
                <th className="font-medium">Avancement</th>
              </tr>
            </thead>
            <tbody>
              {queue.live.map((j) => (
                <tr key={j.id} className="border-t border-line">
                  <td className="py-2 text-ink">{j.userName || j.userId.slice(0, 8)}</td>
                  <td className={j.queued ? "text-amber-200" : "text-accent"}>
                    {j.queued ? `En file #${j.position ?? "?"} · ~${dur(j.waitSeconds)}` : "En cours"}
                  </td>
                  <td className="text-muted">
                    {dur(j.videoSeconds)} · {j.fps} i/s
                  </td>
                  <td className="text-muted">{j.queued ? j.machines : `${j.busy} / ${j.machines}`}</td>
                  <td className="text-muted">{j.queued ? "—" : `${j.progress} %`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-4 text-sm text-muted">Aucun export en ce moment.</p>
        )}
      </section>

      <SummaryBlock title="Dernières 24 heures" s={data.day} />
      <SummaryBlock title="7 derniers jours" s={data.week} />

      <section className="admin-panel p-5">
        <h2 className="font-bold text-ink">Derniers exports</h2>
        <table className="mt-4 w-full text-left text-sm">
          <thead className="text-[11px] text-muted">
            <tr>
              <th className="py-2 font-medium">Date</th>
              <th className="font-medium">Utilisateur</th>
              <th className="font-medium">État</th>
              <th className="font-medium">Vidéo</th>
              <th className="font-medium">Attente</th>
              <th className="font-medium">Durée de l&apos;export</th>
            </tr>
          </thead>
          <tbody>
            {data.recent.map((r) => {
              const st = STATUS[r.status] ?? { label: r.status, cls: "text-muted" };
              return (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-2 text-muted">
                    {new Date(r.createdAt).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="text-ink">{r.user}</td>
                  <td className={st.cls} title={r.error ?? undefined}>
                    {st.label}
                  </td>
                  <td className="text-muted">
                    {dur(r.videoSeconds)} · {r.fps} i/s
                  </td>
                  <td className="text-muted">{dur(r.waitSeconds)}</td>
                  <td className="text-muted">{dur(r.renderSeconds)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
