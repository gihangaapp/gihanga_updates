import { useEffect } from "react";
import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { AdminShell } from "@/components/system/AdminShell";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/system/dashboard")({
  component: StaffDashboardLayout,
});

function StaffDashboardLayout() {
  const navigate = useNavigate();
  const { staffUser, loading } = useAuth();

  useEffect(() => {
    if (loading) return;
    if (!staffUser || staffUser.role === "user") navigate({ to: "/system" });
  }, [loading, staffUser, navigate]);

  if (loading || !staffUser || staffUser.role === "user") {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <span className="grid size-14 place-items-center rounded-2xl border border-border bg-card shadow-soft">
            <Loader2 className="size-6 animate-spin text-primary" />
          </span>
          <p className="text-sm font-semibold text-muted-foreground">Loading console…</p>
        </div>
      </div>
    );
  }

  return (
    <AdminShell>
      <div className="space-y-6">
        <Outlet />
      </div>
    </AdminShell>
  );
}
