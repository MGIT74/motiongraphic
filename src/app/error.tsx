"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import StatusScreen, { primaryAction, secondaryAction } from "@/components/layout/StatusScreen";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[MotionGraphic.si]", error);
  }, [error]);

  // Code court à transmettre au support (identifiant d'erreur du serveur, s'il existe).
  const ref = error.digest ? error.digest.slice(0, 10).toUpperCase() : null;

  return (
    <StatusScreen
      code="Oups"
      title="Un souci est survenu"
      text="Cette page n’a pas pu se charger. Réessayez dans un instant : vos projets sont enregistrés automatiquement."
      actions={
        <>
          <button type="button" onClick={reset} className={primaryAction}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Réessayer
          </button>
          <Link href="/studio" className={secondaryAction}>
            Retour au Studio
          </Link>
        </>
      }
      footnote={
        ref ? (
          <>
            Si le problème continue, transmettez ce code : <span className="font-mono text-ink">{ref}</span>
          </>
        ) : null
      }
    />
  );
}
