import React, { Suspense } from "react";
import { DashboardShell } from "./components/DashboardShell";
import { DashboardProvider, OverviewHeaderProvider } from "./components/Providers";
import { getCurrentUser } from "@/lib/auth";

// The session is request-time data, so everything under the dashboard streams in behind this boundary.
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-loop-navy-deep" />}>
      <AuthedShell>{children}</AuthedShell>
    </Suspense>
  );
}

async function AuthedShell({ children }: { children: React.ReactNode }) {
  const me = await getCurrentUser();
  return (
    <DashboardProvider me={me}>
      <OverviewHeaderProvider>
        <DashboardShell>{children}</DashboardShell>
      </OverviewHeaderProvider>
    </DashboardProvider>
  );
}
