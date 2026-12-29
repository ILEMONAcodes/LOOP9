"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { AuditEntry } from "@/lib/api/types";
import { fetchJson } from "@/lib/usePolling";
import { Card, buttonClass } from "../components/ui";
import { AuditList } from "../components/AuditList";

interface AuditPage {
  data: AuditEntry[];
  meta: { limit: number; nextCursor: string | null };
}

export function AuditTab({ onError }: { onError: (msg: string) => void }) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.settings.audit;
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });

  const fetchPage = useCallback((after: string | null) => fetchJson<AuditPage>(`/api/audit?limit=50${after ? `&cursor=${encodeURIComponent(after)}` : ""}`), []);

  useEffect(() => {
    let cancelled = false;
    fetchPage(null)
      .then((page) => {
        if (cancelled) return;
        setEntries(page.data);
        setCursor(page.meta.nextCursor);
      })
      .catch((e: { code?: string }) => !cancelled && onError(errorMessage(dict.errors, e.code ?? "UNKNOWN")));
    return () => {
      cancelled = true;
    };
  }, [fetchPage, dict.errors, onError]);

  const loadMore = async (after: string) => {
    setLoading(true);
    try {
      const page = await fetchPage(after);
      setEntries((prev) => [...(prev ?? []), ...page.data]);
      setCursor(page.meta.nextCursor);
    } catch (e) {
      onError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card title={t.title} description={t.description}>
      {entries === null ? (
        <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
      ) : entries.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.empty}</p>
      ) : (
        <AuditList entries={entries} labels={t} formatTime={(iso) => dateTime.format(new Date(iso))} />
      )}
      {cursor && (
        <div className="mt-4 text-center">
          <button type="button" disabled={loading} onClick={() => loadMore(cursor)} className={buttonClass.secondary}>
            {t.loadMore}
          </button>
        </div>
      )}
    </Card>
  );
}
