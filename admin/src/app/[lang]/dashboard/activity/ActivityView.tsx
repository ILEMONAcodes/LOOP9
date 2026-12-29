"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ActivityEntry, AuditEntry } from "@/lib/api/types";
import { fetchJson } from "@/lib/usePolling";
import { Card, FilterChips, PageHeader, Pill, buttonClass, icons, useToast } from "../components/ui";
import { AuditList } from "../components/AuditList";

type Filter = "error" | "info" | "audit";

interface ActivityTab {
  data: ActivityEntry[];
  meta: { limit: number; nextCursor: string | null };
}

interface AuditPage {
  data: AuditEntry[];
  meta: { limit: number; nextCursor: string | null };
}

const LIMIT = 50;

export function ActivityView() {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.activity;
  const auditT = dict.dashboard.settings.audit;
  const { toast, showError } = useToast();

  const [filter, setFilter] = useState<Filter>("error");
  /** Rows for `loadedFilter`; stays mounted during filter switches to avoid flicker. */
  const [loadedFilter, setLoadedFilter] = useState<Filter | null>(null);
  const [entries, setEntries] = useState<(ActivityEntry | AuditEntry)[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState<{ filter: Filter; message: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  /** Monotonic fetch id: only the newest load may write state (switches mid-flight). */
  const seq = useRef(0);

  const fetchPage = useCallback((which: Filter, after: string | null) => {
    const endpoint = which === "audit" ? "/api/audit" : "/api/activity";
    const params = new URLSearchParams({ limit: String(LIMIT) });
    if (which !== "audit") params.set("kind", which);
    if (after) params.set("cursor", after);
    return fetchJson<ActivityTab | AuditPage>(`${endpoint}?${params}`);
  }, []);

  const load = useCallback((which: Filter) => {
    const id = ++seq.current;
    fetchPage(which, null)
      .then((page) => {
        if (id !== seq.current) return;
        setEntries(page.data);
        setCursor(page.meta.nextCursor);
        setLoadedFilter(which);
        setExpanded(null);
        setFailed(null);
      })
      .catch((e: { code?: string }) => {
        if (id !== seq.current) return;
        setFailed({ filter: which, message: errorMessage(dict.errors, e.code ?? "UNKNOWN") });
      });
  }, [fetchPage, dict.errors]);

  useEffect(() => {
    load(filter);
  }, [load, filter]);

  /** Renders while another page is loading or a load failed for the current tab. */
  const failedCurrent = failed?.filter === filter;

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    const id = seq.current;
    try {
      const page = await fetchPage(filter, cursor);
      if (id !== seq.current) return;
      setEntries((prev) => [...(prev ?? []), ...page.data]);
      setCursor(page.meta.nextCursor);
    } catch (e) {
      if (id !== seq.current) return;
      showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggled = (id: string) => setExpanded((current) => (current === id ? null : id));

  const userLabel = (entry: ActivityEntry) => {
    const name = [entry.userFirstName, entry.userLastName].filter(Boolean).join(" ").trim();
    if (name) return name;
    if (entry.userEmail) return entry.userEmail;
    return t.system;
  };

  const timeLabel = (iso: string) => {
    const dt = new Date(iso);
    const minutesAgo = Math.max(0, Math.round((now - dt.getTime()) / 60_000));
    if (minutesAgo < 7 * 24 * 60) {
      const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
      if (minutesAgo < 60) return rtf.format(-minutesAgo, "minute");
      if (minutesAgo < 1440) return rtf.format(-Math.round(minutesAgo / 60), "hour");
      return rtf.format(-Math.round(minutesAgo / 1440), "day");
    }
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(dt);
  };

  const isActivity = (entry: ActivityEntry | AuditEntry): entry is ActivityEntry => "kind" in entry;

  return (
    <div className="max-w-5xl space-y-7 animate-fade-in">
      <PageHeader
        tone="cream"
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <button type="button" onClick={() => load(filter)} className={buttonClass.secondary}>
            <span className="w-4 h-4 inline-flex" aria-hidden>
              {icons.refresh}
            </span>
            {t.refresh}
          </button>
        }
      />

      <div className="rounded-[28px] border border-white/10 bg-loop-navy-raised/70 p-3 sm:p-4 shadow-[0_14px_36px_rgba(8,26,42,0.3)]">
        <FilterChips
          label={t.filterLabel}
          value={filter}
          onChange={setFilter}
          options={[
            { key: "error" as Filter, label: t.tabs.errors },
            { key: "info" as Filter, label: t.tabs.info },
            { key: "audit" as Filter, label: t.tabs.audit },
          ]}
        />
      </div>

      <Card>
        {failedCurrent ? (
          <p className="py-10 px-6 text-center text-sm font-bold text-loop-coral bg-loop-coral/10 rounded-3xl">{failed?.message ?? dict.errors.UNKNOWN}</p>
        ) : loadedFilter !== filter ? (
          <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
        ) : entries === null ? (
          <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
        ) : filter === "audit" ? (
          entries.filter((actionRow) => !isActivity(actionRow)).length === 0 ? (
            <p className="py-14 px-6 text-center text-sm font-bold text-loop-ink-soft bg-white/50 rounded-3xl border-2 border-dashed border-loop-cream-dim">{auditT.empty}</p>
          ) : (
          <AuditList entries={entries.filter((row): row is AuditEntry => !isActivity(row))} labels={auditT} formatTime={timeLabel} />
          )
        ) : entries.length === 0 ? (
          <p className="py-14 px-6 text-center text-sm font-bold text-loop-ink-soft bg-white/50 rounded-3xl border-2 border-dashed border-loop-cream-dim">
            {filter === "error" ? t.empty.errors : t.empty.info}
          </p>
        ) : (
          <ul className="space-y-2">
            {entries.filter(isActivity).map((entry) => {
              const e = entry;
              const key = String(e.id);
              const error = e.kind === "error";
              const open = expanded === key;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => toggled(key)}
                    className="admin-focus w-full flex items-start gap-3.5 px-3.5 py-3.5 rounded-3xl text-left transition hover:bg-white/70 cursor-pointer"
                    aria-expanded={open}
                  >
                    <span
                      className={`mt-0.5 w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center shadow ${
                        error ? "bg-loop-coral text-white" : "bg-loop-sky text-loop-navy"
                      }`}
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden>
                        {error ? (
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                        ) : (
                          <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        )}
                      </svg>
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 flex-wrap">
                        <Pill dot tone={error ? "coral" : "sky"}>{e.code}</Pill>
                        {e.status_code && (
                          <span className="rounded-full bg-loop-navy px-2.5 py-1 text-[11px] font-black text-loop-cream font-mono">HTTP {e.status_code}</span>
                        )}
                      </span>
                      <span className={`block text-[15px] mt-2 break-words ${error ? "text-loop-navy font-extrabold" : "text-loop-navy font-semibold"}`}>
                        {e.message}
                      </span>
                      <span className="block text-[13px] font-medium text-loop-ink-soft mt-1.5 leading-relaxed">
                        {userLabel(e)}
                        {e.path && <span className="block truncate font-mono">{e.method ?? ""} {e.path}</span>}
                        <span className="block">{timeLabel(e.at)}</span>
                      </span>
                    </span>
                    <svg
                      className={`w-4 h-4 mt-1 shrink-0 text-loop-ink-soft/70 transition-transform ${open ? "rotate-180" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                      aria-hidden
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {open && (
                    <div className="px-3.5 pb-4 -mt-1">
                      {e.stack && (
                        <pre className="whitespace-pre-wrap break-words bg-loop-navy rounded-2xl p-4 text-[11px] leading-relaxed font-mono text-loop-cream/90 overflow-x-auto no-scrollbar max-h-64 overflow-y-auto">
                          {e.stack}
                        </pre>
                      )}
                      <dl className="mt-2 text-xs text-loop-ink-soft space-y-0.5 font-mono">
                        {e.request_id && <div>request_id: {e.request_id}</div>}
                        {e.ip && <div>ip: {e.ip}</div>}
                      </dl>
                      {e.context && Object.keys(e.context).length > 0 && (
                        <pre className="mt-2 whitespace-pre-wrap break-words bg-loop-navy rounded-2xl p-4 text-[11px] font-mono text-loop-cream/90 overflow-x-auto no-scrollbar">
                          {JSON.stringify(e.context, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!failedCurrent && loadedFilter === filter && entries !== null && cursor && (
          <div className="mt-4 text-center">
            <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className={buttonClass.secondary}>
              {auditT.loadMore}
            </button>
          </div>
        )}
      </Card>
      {toast}
    </div>
  );
}
