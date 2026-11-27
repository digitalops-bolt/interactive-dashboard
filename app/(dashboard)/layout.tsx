import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { requireEmployee } from "@/lib/require-employee";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Middleware already blocks non-employees; this is one more layer. NOT sufficient alone —
  // layouts don't re-run on client navigations — so every page calls requireEmployee() too.
  await requireEmployee();

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="flex-1">{children}</main>
      </div>
    </div>
  );
}
