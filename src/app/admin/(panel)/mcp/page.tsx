import { redirect } from "next/navigation";
import McpTokensPanel from "@/components/settings/McpTokensPanel";
import { adminPageStatus } from "@/lib/admin/page-guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connexions MCP — Administration", robots: { index: false, follow: false } };

/** Connexions MCP dans l'administration (même panneau que /settings/mcp, vue administrateur). */
export default async function AdminMcpPage() {
  const status = await adminPageStatus();
  if (status === "anon") redirect("/login");
  if (status !== "ok") redirect("/settings/mcp");
  return (
    <div className="text-ink">
      <h1 className="text-2xl font-bold sm:text-3xl">Connexions MCP</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Connectez vos assistants IA à vos projets MotionGraphic et gérez les jetons des utilisateurs.
      </p>
      <McpTokensPanel isAdmin />
    </div>
  );
}
