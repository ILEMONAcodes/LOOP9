"use client";

import React from "react";
import type { AuditEntry } from "@/lib/api/types";

interface AuditLabels {
  time: string;
  action: string;
  entity: string;
  reason: string;
}

/** Audit rows as stacked cards on phones and a compact table from `sm` up. */
export function AuditList({
  entries,
  labels,
  formatTime,
}: {
  entries: AuditEntry[];
  labels: AuditLabels;
  formatTime: (iso: string) => string;
}) {
  return (
    <>
      <ul className="sm:hidden space-y-3">
        {entries.map((e) => (
          <li key={e.id} className="rounded-3xl ring-1 ring-loop-cream-dim bg-white/70 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <span className="rounded-full bg-loop-navy px-2.5 py-1 font-mono text-[11px] font-bold text-loop-cream break-all">{e.action}</span>
              <time dateTime={e.at} className="shrink-0 text-xs text-loop-ink-soft">
                {formatTime(e.at)}
              </time>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              <dt className="text-loop-ink-soft/70">{labels.entity}</dt>
              <dd className="text-loop-ink-soft min-w-0">
                {e.entity_type}
                {e.entity_id && <span className="block font-mono text-loop-ink-soft/70 truncate">{e.entity_id}</span>}
              </dd>
              {e.reason && (
                <>
                  <dt className="text-loop-ink-soft/70">{labels.reason}</dt>
                  <dd className="text-loop-ink-soft break-words">{e.reason}</dd>
                </>
              )}
            </dl>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block overflow-x-auto no-scrollbar">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-loop-navy text-loop-cream text-[11px] uppercase tracking-[0.1em]">
              <th scope="col" className="py-3 pl-4 pr-3 font-black rounded-l-full">{labels.time}</th>
              <th scope="col" className="py-3 pr-3 font-black">{labels.action}</th>
              <th scope="col" className="py-3 pr-3 font-black">{labels.entity}</th>
              <th scope="col" className="py-3 pr-4 font-black rounded-r-full">{labels.reason}</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-loop-cream-dim/60">
            {entries.map((e) => (
              <tr key={e.id} className="align-top hover:bg-white/60 transition">
                <td className="py-3 pl-4 pr-3 whitespace-nowrap font-semibold text-loop-ink-soft">{formatTime(e.at)}</td>
                <td className="py-3 pr-3">
                  <span className="rounded-full bg-loop-navy px-2.5 py-1 font-mono text-[11px] font-bold text-loop-cream">{e.action}</span>
                </td>
                <td className="py-3 pr-3 font-semibold text-loop-ink-soft">
                  {e.entity_type}
                  {e.entity_id && (
                    <span className="block text-xs text-loop-ink-soft/70 font-mono truncate max-w-[160px]" title={e.entity_id}>
                      {e.entity_id}
                    </span>
                  )}
                </td>
                <td className="py-3 pr-4 font-medium text-loop-ink-soft">{e.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
