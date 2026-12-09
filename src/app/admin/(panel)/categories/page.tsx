import type { Metadata } from "next";
import AdminDashboardPage from "@/components/admin/AdminDashboardPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Catégories — Administration", robots: { index: false, follow: false } };

export default function Page() {
  return <AdminDashboardPage tab="categories" />;
}
