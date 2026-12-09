import type { Metadata } from "next";
import AdminDashboardPage from "@/components/admin/AdminDashboardPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Administration", robots: { index: false, follow: false } };

export default function Page() {
  return <AdminDashboardPage tab="overview" />;
}
