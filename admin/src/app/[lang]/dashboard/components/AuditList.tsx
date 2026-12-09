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
          <li key={e.id} className="rounded-xl border border-gray-100 bg-gray-50/60 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <span className="font-mono text-xs font-semibold text-gray-900 break-all">{e.action}</span>
              <time dateTime={e.at} className="shrink-0 text-xs text-gray-500">
                {formatTime(e.at)}
              </time>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              <dt className="text-gray-400">{labels.entity}</dt>
              <dd className="text-gray-700 min-w-0">
                {e.entity_type}
                {e.entity_id && <span className="block font-mono text-gray-400 truncate">{e.entity_id}</span>}
              </dd>
              {e.reason && (
                <>
                  <dt className="text-gray-400">{labels.reason}</dt>
                  <dd className="text-gray-700 break-words">{e.reason}</dd>
                </>
              )}
            </dl>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block overflow-x-auto no-scrollbar">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-gray-500 border-b border-gray-200">
              <th scope="col" className="py-2 pr-3 font-semibold">{labels.time}</th>
              <th scope="col" className="py-2 pr-3 font-semibold">{labels.action}</th>
              <th scope="col" className="py-2 pr-3 font-semibold">{labels.entity}</th>
              <th scope="col" className="py-2 font-semibold">{labels.reason}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {entries.map((e) => (
              <tr key={e.id} className="align-top">
                <td className="py-2 pr-3 whitespace-nowrap text-gray-600">{formatTime(e.at)}</td>
                <td className="py-2 pr-3 font-mono text-xs">{e.action}</td>
                <td className="py-2 pr-3 text-gray-600">
                  {e.entity_type}
                  {e.entity_id && (
                    <span className="block text-xs text-gray-400 font-mono truncate max-w-[160px]" title={e.entity_id}>
                      {e.entity_id}
                    </span>
                  )}
                </td>
                <td className="py-2 text-gray-600">{e.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
