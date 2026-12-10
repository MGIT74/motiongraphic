"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  Clapperboard,
  Code2,
  Film,
  FolderOpen,
  Layers3,
  LayoutDashboard,
  Plug,
  Settings,
  Sparkles,
  Users,
  type LucideIcon,
} from "lucide-react";
import BrandMark from "@/components/brand/LogoMark";

type NavItem = { href: string; label: string; Icon: LucideIcon; external?: boolean };

/** Une page par menu : la barre latérale reste affichée sur toute l'administration. */
const WORKSPACE: NavItem[] = [
  { href: "/admin", label: "Vue d’ensemble", Icon: LayoutDashboard },
  { href: "/admin/templates", label: "Templates", Icon: Layers3 },
  { href: "/admin/categories", label: "Catégories", Icon: FolderOpen },
  { href: "/admin/statistiques", label: "Statistiques", Icon: BarChart3 },
  { href: "/admin/lab", label: "Template Lab", Icon: Code2 },
];
const PLATFORM: NavItem[] = [
  { href: "/admin/beta", label: "Demandes de bêta", Icon: Sparkles },
  { href: "/admin/users", label: "Gestion des utilisateurs", Icon: Users },
  { href: "/admin/galerie", label: "Galerie du site", Icon: Film },
  { href: "/admin/exports", label: "Exports vidéo", Icon: Activity },
  { href: "/admin/parametres", label: "Paramètres du site", Icon: Settings },
  { href: "/admin/mcp", label: "Connexions MCP", Icon: Plug },
  { href: "/studio", label: "Ouvrir le Studio", Icon: Clapperboard, external: true },
];

function isActive(pathname: string, href: string) {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = !item.external && isActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={`flex w-full shrink-0 items-center gap-3 whitespace-nowrap rounded-xl px-3 py-3 text-left text-sm transition-colors ${
        active ? "admin-nav-active" : "text-muted hover:bg-elevated hover:text-ink"
      }`}
    >
      <item.Icon className="h-4 w-4" aria-hidden="true" /> {item.label}
    </Link>
  );
}

/** Cadre de l'administration : en-tête + barre latérale persistante + contenu de la page. */
export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="admin-shell">
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8 2xl:px-10">
        <div className="mb-7 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-5 py-4">
          <Link href="/admin" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-black">
              <BrandMark className="h-4 w-7" />
            </div>
            <div>
              <p className="text-base font-bold text-ink">
                MotionGraphic<span className="text-accent">.si</span>
              </p>
              <p className="text-xs text-muted">Espace administrateur</p>
            </div>
          </Link>
          <span className="text-xs text-muted">Administration</span>
        </div>
        <div className="grid gap-6 lg:grid-cols-[235px_minmax(0,1fr)]">
          <nav aria-label="Administration" className="admin-panel h-fit p-3 lg:sticky lg:top-6">
            <div className="flex gap-1 overflow-x-auto lg:block lg:space-y-0.5">
              <p className="hidden px-3 py-3 text-[10px] font-semibold uppercase tracking-widest text-muted lg:block">Workspace</p>
              {WORKSPACE.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} />
              ))}
              <p className="hidden px-3 pb-2 pt-5 text-[10px] font-semibold uppercase tracking-widest text-muted lg:block">Plateforme</p>
              {PLATFORM.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} />
              ))}
            </div>
          </nav>
          <main className="min-w-0">{children}</main>
        </div>
      </div>
    </div>
  );
}
