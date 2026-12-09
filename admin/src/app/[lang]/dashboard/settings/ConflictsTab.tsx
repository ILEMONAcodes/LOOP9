"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { SyncConflict } from "@/lib/api/types";
import { resolveSyncConflictAction } from "@/lib/actions/workflow";
import { fetchJson } from "@/lib/usePolling";
import { Card, Field, Modal, Pill, buttonClass, inputClass } from "../components/ui";

/**
 * Offline sync conflicts (e.g. a phone replayed an edit the server rejected). Resolving only
 * records the decision; any data fix is made where the data lives (time sheet, task, …).
 */
export function ConflictsTab({
  users,
  onSuccess,
  onError,
}: {
  users: Record<string, string>;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.settings.conflicts;
  const [status, setStatus] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<SyncConflict[] | null>(null);
  const [deciding, setDeciding] = useState<{ row: SyncConflict; status: "resolved" | "dismissed" } | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const load = useCallback(
    () =>
      fetchJson<SyncConflict[]>(`/api/sync-conflicts${status === "open" ? "?status=open" : ""}`)
        .then(setRows)
        .catch((e: { code?: string }) => onError(errorMessage(dict.errors, e.code ?? "UNKNOWN"))),
    [status, dict.errors, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async () => {
    if (!deciding) return;
    setSaving(true);
    const res = await resolveSyncConflictAction(deciding.row.id, deciding.status, note);
    setSaving(false);
    if (!res.ok) return onError(errorMessage(dict.errors, res.code));
    onSuccess(deciding.status === "resolved" ? t.resolvedMsg : t.dismissedMsg);
    setDeciding(null);
    setNote("");
    void load();
  };

  return (
    <Card
      title={t.title}
      description={t.description}
      actions={
        <select value={status} onChange={(e) => setStatus(e.target.value as "open" | "all")} aria-label={t.title} className={`${inputClass} w-auto`}>
          <option value="open">{t.showOpen}</option>
          <option value="all">{t.showAll}</option>
        </select>
      }
    >
      {rows === null ? (
        <p className="text-sm text-gray-500">{dict.common.loading}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500">{t.empty}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((c) => (
            <li key={c.id} className="rounded-2xl border border-gray-200 p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm">{users[c.user_id] ?? c.user_id}</span>
                <Pill tone="orange">{c.conflict_type}</Pill>
                <Pill tone="gray">{c.entity_type}{c.op_type ? ` · ${c.op_type}` : ""}</Pill>
                {c.status !== "open" && <Pill tone={c.status === "resolved" ? "green" : "gray"}>{t.statuses[c.status]}</Pill>}
                <span className="ml-auto text-xs text-gray-400">{dateTime.format(new Date(c.created_at))}</span>
              </div>
              {c.client_ts && (
                <p className="text-xs text-gray-500">
                  {t.recordedOnPhone}: {dateTime.format(new Date(c.client_ts))}
                </p>
              )}
              {c.details && Object.keys(c.details).length > 0 && (
                <pre className="text-xs bg-gray-50 rounded-xl p-3 overflow-x-auto max-h-40 no-scrollbar">{JSON.stringify(c.details, null, 2)}</pre>
              )}
              {c.status === "open" && (
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => setDeciding({ row: c, status: "resolved" })} className={buttonClass.primary}>
                    {t.resolve}
                  </button>
                  <button type="button" onClick={() => setDeciding({ row: c, status: "dismissed" })} className={buttonClass.secondary}>
                    {t.dismiss}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Modal open={deciding !== null} onClose={() => setDeciding(null)} closeLabel={dict.dashboard.ui.close} title={deciding?.status === "resolved" ? t.resolve : t.dismiss}>
        <div className="space-y-4">
          <Field label={t.note}>
            {(id) => <input id={id} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t.notePlaceholder} className={inputClass} />}
          </Field>
          <div className="flex gap-3">
            <button type="button" onClick={() => setDeciding(null)} className={`${buttonClass.secondary} flex-1`}>
              {dict.dashboard.ui.cancel}
            </button>
            <button type="button" disabled={saving} onClick={decide} className={`${buttonClass.primary} flex-1`}>
              {dict.dashboard.ui.save}
            </button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
