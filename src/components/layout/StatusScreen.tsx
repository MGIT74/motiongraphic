import type { ReactNode } from "react";
import BrandMark from "@/components/brand/LogoMark";

/**
 * Écran plein (404, erreur) du Studio : recouvre l'ancien en-tête / pied de page du site,
 * style sombre du Studio, grand code avec curseur bleu (comme la 404 du site vitrine).
 */
export default function StatusScreen({
  code,
  title,
  text,
  actions,
  footnote,
}: {
  code: string;
  title: string;
  text: string;
  actions: ReactNode;
  footnote?: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-y-auto bg-black text-ink">
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[55vh]"
        style={{ background: "radial-gradient(60% 70% at 50% 110%, rgba(10,132,255,0.28) 0%, rgba(10,132,255,0.08) 45%, transparent 75%)" }}
        aria-hidden="true"
      />
      <header className="relative flex items-center gap-3 px-6 py-5 sm:px-10">
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-black" aria-hidden="true">
          <BrandMark className="h-3.5 w-6" />
        </span>
        <span className="text-base font-bold tracking-tight">
          MotionGraphic<span className="text-accent">.si</span>
        </span>
        <span className="ml-1 rounded-full bg-accent/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">Studio</span>
      </header>
      <main className="relative flex flex-1 flex-col items-center justify-center px-6 pb-20 text-center">
        <p className="flex items-center font-extrabold leading-none tracking-[-0.08em] text-ink" style={{ fontSize: "clamp(88px, 15vw, 170px)" }}>
          {code}
          <span className="ml-3 inline-block h-[0.78em] w-[0.06em] min-w-1 animate-[mgs-blink_0.85s_steps(1)_infinite] bg-accent motion-reduce:animate-none" aria-hidden="true" />
        </p>
        <h1 className="mt-6 font-mono text-xl font-medium tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-muted sm:text-base">{text}</p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">{actions}</div>
        {footnote ? <div className="mt-8 text-xs text-muted">{footnote}</div> : null}
      </main>
      <style>{`@keyframes mgs-blink { 50% { opacity: 0; } }`}</style>
    </div>
  );
}

export const primaryAction =
  "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-accent px-6 text-sm font-semibold text-white transition-colors hover:bg-accent/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";
export const secondaryAction =
  "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-6 text-sm font-medium text-ink transition-colors hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";
