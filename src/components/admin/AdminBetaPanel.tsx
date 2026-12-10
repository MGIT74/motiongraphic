"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Mail, RotateCcw, X } from "lucide-react";

interface BetaRequest {
  id: string;
  created_at: string;
  email: string;
  name: string | null;
  company: string;
  website: string | null;
  role: string | null;
  team_size: string | null;
  use_case: string | null;
  source: string | null;
  status: "pending" | "invited" | "declined";
  invited_at: string | null;
  admin_note: string | null;
  personal_email: boolean;
}

const TABS = [
  { key: "pending", label: "À traiter" },
  { key: "invited", label: "Invitées" },
  { key: "declined", label: "Refusées" },
] as const;

const date = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Demandes d'accès à la bêta : inviter (email d'invitation) ou refuser. */
export default function AdminBetaPanel() {
  const [items, setItems] = useState<BetaRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BetaRequest["status"]>("pending");
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/beta", { cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: BetaRequest[]; error?: string };
    if (!json.ok) {
      setError(json.error ?? "Lecture impossible.");
      setItems([]);
      return;
    }
    setError(null);
    setItems(json.items ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial
    void load();
  }, [load]);

  const act = async (item: BetaRequest, action: "invite" | "decline" | "reopen") => {
    setBusy(item.id);
    setFlash(null);
    const res = await fetch(`/api/admin/beta/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!json.ok) setError(json.error ?? "Action impossible.");
    else if (action === "invite") setFlash(`Invitation envoyée à ${item.email}.`);
    await load();
    setBusy(null);
  };

  const shown = (items ?? []).filter((i) => i.status === tab);
  return (
    <div className="mt-8">
      {error ? <p className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">{error}</p> : null}
      {flash ? <p className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{flash}</p> : null}
      <div className="flex gap-2">
        {TABS.map((t) => {
          const n = (items ?? []).filter((i) => i.status === t.key).length;
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`cursor-pointer rounded-full px-4 py-2 text-sm ${tab === t.key ? "bg-accent text-white" : "border border-line text-muted hover:text-ink"}`}>
              {t.label} · {n}
            </button>
          );
        })}
      </div>

      {items === null ? (
        <p className="mt-8 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Chargement…
        </p>
      ) : shown.length === 0 ? (
        <p className="mt-8 text-sm text-muted">Aucune demande ici pour le moment.</p>
      ) : (
        <div className="mt-6 space-y-3">
          {shown.map((it) => (
            <article key={it.id} className="admin-panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">
                    {it.company}
                    {it.team_size ? <span className="ml-2 text-xs font-normal text-muted">{it.team_size === "1" ? "1 personne" : `${it.team_size} personnes`}</span> : null}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" /> {it.email}
                    </span>
                    {it.personal_email ? <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-200">Email personnel</span> : null}
                    {it.name ? <span>{it.name}{it.role ? ` · ${it.role}` : ""}</span> : it.role ? <span>{it.role}</span> : null}
                    {it.website ? (
                      <a href={it.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                        {it.website.replace(/^https?:\/\//, "")} <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </p>
                </div>
                <p className="text-xs text-muted">
                  Demande du {date(it.created_at)}
                  {it.invited_at ? <> · invitée le {date(it.invited_at)}</> : null}
                </p>
              </div>
              {it.use_case ? <p className="mt-3 whitespace-pre-wrap rounded-xl bg-background p-3 text-sm text-ink/90">{it.use_case}</p> : null}
              {it.source ? <p className="mt-2 text-xs text-muted">Nous a connus par : {it.source}</p> : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {it.status !== "invited" ? (
                  <Btn primary busy={busy === it.id} onClick={() => act(it, "invite")}>
                    <Check className="h-3.5 w-3.5" /> Inviter
                  </Btn>
                ) : (
                  <Btn busy={busy === it.id} onClick={() => act(it, "invite")}>
                    <Mail className="h-3.5 w-3.5" /> Renvoyer l&apos;invitation
                  </Btn>
                )}
                {it.status === "pending" ? (
                  <Btn busy={busy === it.id} onClick={() => act(it, "decline")}>
                    <X className="h-3.5 w-3.5" /> Refuser
                  </Btn>
                ) : null}
                {it.status === "declined" ? (
                  <Btn busy={busy === it.id} onClick={() => act(it, "reopen")}>
                    <RotateCcw className="h-3.5 w-3.5" /> Remettre à traiter
                  </Btn>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function Btn({ children, onClick, busy, primary }: { children: React.ReactNode; onClick: () => void; busy?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50 ${primary ? "bg-accent text-white hover:bg-accent/85" : "border border-line text-ink hover:border-accent/50"}`}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      {children}
    </button>
  );
}
