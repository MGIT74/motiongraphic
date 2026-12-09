import AdminShell from "@/components/admin/AdminShell";
import { adminPageStatus } from "@/lib/admin/page-guard";

export const dynamic = "force-dynamic";

/** Toutes les pages d'administration partagent l'en-tête et la barre latérale (administrateurs seulement). */
export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  if ((await adminPageStatus()) !== "ok") return children;
  return <AdminShell>{children}</AdminShell>;
}
