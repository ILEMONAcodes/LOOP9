"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/context/I18nContext";
import { getProjectAction } from "@/lib/actions/projects";
import type { ProjectRow } from "@/lib/api/types";
import { Card, buttonClass } from "@/app/[lang]/dashboard/components/ui";
import { ProjectQR } from "@/app/[lang]/dashboard/components/ProjectQR";

/**
 * Post-creation confirmation screen: share QR code + "Go home". Reached right
 * after creating a project instead of bouncing back to the dashboard grid.
 */
export function ProjectCreatedView({ projectId }: { projectId: string }) {
  const { dict } = useI18n();
  const [project, setProject] = useState<ProjectRow | null>(null);
  const [failed, setFailed] = useState(false);
  const tCard = dict.dashboard.projectCard;

  useEffect(() => {
    let cancelled = false;
    getProjectAction(projectId).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setFailed(true);
        return;
      }
      setProject(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return (
    <div className="max-w-xl mx-auto animate-fade-in space-y-5">
      <header className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">{project?.name ?? tCard.qrTitle}</h1>
        {project && <p className="text-sm text-gray-500 mt-1">{project.address || tCard.streetPlaceholder}</p>}
      </header>

      <Card title={tCard.qrTitle}>
        <div className="flex flex-col items-center gap-5">
          {failed ? (
            <p className="text-sm text-gray-400">{tCard.noProjects}</p>
          ) : project ? (
            <>
              <ProjectQR
                projectId={project.id}
                projectName={project.name}
                projectCode={project.code}
                shareLabel={tCard.shareQr}
                labels={{
                  share: tCard.shareQr,
                  copyLink: tCard.copyLink,
                  copied: tCard.copied,
                  copyCode: tCard.copyCode || "Copy Code",
                  download: tCard.downloadQr,
                  print: tCard.printQr,
                }}
              />
              <div className="w-full max-w-sm rounded-xl bg-blue-50/70 border border-blue-200/80 p-3 text-center">
                <p className="text-xs text-blue-900 font-medium">
                  {tCard.codeRegistrationHint ||
                    "Give this code or QR to employees during mobile registration so they are automatically added to this project."}
                </p>
              </div>
            </>
          ) : (
            <div className="w-[220px] h-[220px] rounded-2xl bg-gray-100 animate-pulse" aria-hidden="true" />
          )}
          <p className="text-xs text-gray-500 text-center max-w-xs">{tCard.qrHint}</p>
        </div>
      </Card>

      <Link href="/dashboard" className={`${buttonClass.primary} w-full justify-center`}>
        {tCard.goHome}
      </Link>
    </div>
  );
}
