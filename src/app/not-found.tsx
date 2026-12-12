import Link from "next/link";
import { ArrowRight, Globe } from "lucide-react";
import StatusScreen, { primaryAction, secondaryAction } from "@/components/layout/StatusScreen";

export const metadata = { title: "Page introuvable", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <StatusScreen
      code="404"
      title="Page introuvable…"
      text="Le lien est peut-être erroné ou la page a été déplacée. Vos projets vous attendent dans le Studio."
      actions={
        <>
          <Link href="/studio" className={primaryAction}>
            Retour au Studio <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <a href="https://motiongraphic.si" className={secondaryAction}>
            <Globe className="h-4 w-4" aria-hidden="true" /> motiongraphic.si
          </a>
        </>
      }
    />
  );
}
