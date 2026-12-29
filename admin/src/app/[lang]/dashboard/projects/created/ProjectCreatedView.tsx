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
      <header className="relative overflow-hidden rounded-[28px] sm:rounded-[32px] bg-loop-green px-6 py-8 text-center text-white shadow-[0_18px_44px_rgba(8,26,42,0.35)]">
        <span aria-hidden="true" className="pointer-events-none absolute -left-12 -top-16 h-44 w-44 rounded-full border-[18px] border-white/15" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-8 -bottom-20 h-40 w-40 rounded-full border-[14px] border-dashed border-white/15" />
        <span aria-hidden="true" className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-white text-loop-green shadow">
          <svg className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </span>
        <h1 className="relative loop-display text-4xl sm:text-5xl">{project?.name ?? tCard.qrTitle}</h1>
        {project && <p className="relative text-[15px] font-bold text-white/85 mt-2.5">{project.address || tCard.streetPlaceholder}</p>}
      </header>

      <Card title={tCard.qrTitle}>
        <div className="flex flex-col items-center gap-5">
          {failed ? (
            <p className="rounded-3xl bg-loop-coral/10 px-5 py-4 text-sm font-bold text-loop-coral">{tCard.noProjects}</p>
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
              <div className="w-full max-w-sm rounded-3xl bg-loop-sky px-5 py-4 text-center">
                <p className="text-sm text-loop-navy font-bold leading-relaxed">
                  {tCard.codeRegistrationHint ||
                    "Give this code or QR to employees during mobile registration so they are automatically added to this project."}
                </p>
              </div>
            </>
          ) : (
            <div className="w-[220px] h-[220px] rounded-[28px] bg-loop-cream-dim animate-pulse" aria-hidden="true" />
          )}
          <p className="text-sm font-semibold text-loop-ink-soft text-center max-w-sm leading-relaxed">{tCard.qrHint}</p>
        </div>
      </Card>

      <Link href="/dashboard" className={`${buttonClass.primary} w-full justify-center`}>
        {tCard.goHome}
      </Link>
    </div>
  );
}
