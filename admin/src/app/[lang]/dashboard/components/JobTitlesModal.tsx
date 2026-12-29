"use client";

import React, { useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { JobTitleRow } from "@/lib/api/types";
import { readTitleWorkTypes, setTitleWorkType, type TitleWorkTypeMap } from "@/lib/job-title-work-types";
import { addCompanyWorkType, renameCompanyWorkType, removeCompanyWorkType, useAllWorkTypes, type WorkTypeEntry } from "@/lib/company-work-types";
import { Modal, icons, inputClass } from "./ui";

export function JobTitlesModal({
  open,
  onClose,
  titles,
  onAdd,
  onRename,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  titles: JobTitleRow[];
  onAdd: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.jobTitles;
  const tForm = dict.dashboard.projectForm;
  const [tab, setTab] = useState<"jobTitles" | "workTypes">("jobTitles");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Local job-title ↔ work-type mapping (localStorage, see lib/job-title-work-types.ts). */
  const [titleWorkTypes, setTitleWorkTypes] = useState<TitleWorkTypeMap>(() => readTitleWorkTypes());

  const setWorkType = (titleId: string, workType: string | "") => {
    setTitleWorkType(titleId, workType as (typeof titleWorkTypes)[string]);
    setTitleWorkTypes((prev) => {
      const next = { ...prev };
      if (workType) next[titleId] = workType as (typeof titleWorkTypes)[string];
      else delete next[titleId];
      return next;
    });
  };

  /** Titles that carry each work type, shown as annotations in the tab list. */
  const titlesByWorkType = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const title of titles) {
      const wt = titleWorkTypes[title.id];
      if (!wt) continue;
      map.set(wt, [...(map.get(wt) ?? []), title.name]);
    }
    return map;
  }, [titles, titleWorkTypes]);

  // --- Work-type tab state (UI-only store, see lib/company-work-types.ts).
  const workTypes = useAllWorkTypes();
  const [wtValue, setWtValue] = useState("");
  const [wtError, setWtError] = useState<string | null>(null);
  const [wtEditing, setWtEditing] = useState<string | null>(null);
  const [wtEditingName, setWtEditingName] = useState("");
  const [wtBusy, setWtBusy] = useState<string | null>(null);

  const submitWorkTypeAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setWtBusy("add");
    setWtError(null);
    try {
      const res = addCompanyWorkType(wtValue);
      if (!res.ok) {
        setWtError(res.reason === "dupe" ? t.workTypeDupe : t.workTypeInvalid);
        return;
      }
      setWtValue("");
    } finally {
      setWtBusy(null);
    }
  };

  const submitWorkTypeRename = (value: string) => {
    const trimmed = wtEditingName.trim();
    if (!trimmed) return;
    setWtBusy(value);
    setWtError(null);
    try {
      const res = renameCompanyWorkType(value, trimmed);
      if (!res.ok) {
        setWtError(res.reason === "dupe" ? t.workTypeDupe : t.workTypeInvalid);
        return;
      }
      setWtEditing(null);
      setWtEditingName("");
    } finally {
      setWtBusy(null);
    }
  };

  const submitWorkTypeDelete = (wt: WorkTypeEntry) => {
    if (titlesByWorkType.get(wt.value)?.length) {
      setWtError(t.workTypeInUse);
      return;
    }
    setWtBusy(wt.value);
    setWtError(null);
    try {
      removeCompanyWorkType(wt.value);
      if (wtEditing === wt.value) {
        setWtEditing(null);
        setWtEditingName("");
      }
    } finally {
      setWtBusy(null);
    }
  };

  const submitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = value.trim();
    if (!name) return;
    if (titles.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      setError(t.dupe);
      return;
    }
    setBusyId("add");
    setError(null);
    try {
      const ok = await onAdd(name);
      if (ok) {
        setValue("");
      }
    } finally {
      setBusyId(null);
    }
  };

  const startEditing = (title: JobTitleRow) => {
    setEditingId(title.id);
    setEditingName(title.name);
    setError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditingName("");
  };

  const submitRename = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    const current = titles.find((x) => x.id === id);
    if (current && current.name === trimmed) {
      cancelEditing();
      return;
    }
    if (titles.some((x) => x.id !== id && x.name.toLowerCase() === trimmed.toLowerCase())) {
      setError(t.dupe);
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const ok = await onRename(id, trimmed);
      if (ok) {
        cancelEditing();
      }
    } finally {
      setBusyId(null);
    }
  };

  const submitDelete = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await onDelete(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.title} closeLabel={dict.dashboard.ui.close}>
      <p className="text-sm font-semibold text-loop-ink-soft -mt-3 mb-5 leading-relaxed">{t.subtitle}</p>

      {/* Tab switcher */}
      <div role="tablist" className="flex gap-1.5 p-1.5 mb-5 rounded-full bg-loop-cream-dim">
        {(
          [
            { key: "jobTitles" as const, label: t.title },
            { key: "workTypes" as const, label: tForm.workType },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`admin-focus flex-1 min-h-11 rounded-full text-sm font-extrabold transition cursor-pointer ${
              tab === item.key ? "bg-loop-navy shadow text-loop-cream" : "text-loop-navy/60 hover:text-loop-navy"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Job Titles Tab */}
      {tab === "jobTitles" && (
        <>
          <form onSubmit={submitAdd} className="flex gap-2 mb-1.5">
            <input
              type="text"
              data-autofocus
              value={value}
              disabled={busyId === "add"}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              placeholder={t.inputPlaceholder}
              aria-label={t.add}
              className={`${inputClass} flex-1`}
              maxLength={60}
            />
            <button
              type="submit"
              disabled={busyId === "add" || !value.trim()}
              aria-label={t.add}
              className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy flex items-center justify-center shadow-[0_10px_24px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busyId === "add" ? (
                <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                </svg>
              )}
            </button>
          </form>
          <p role="alert" className={`text-xs mt-1 mb-4 min-h-4 ${error ? "text-loop-coral" : ""}`}>
            {error ?? ""}
          </p>

          {titles.length === 0 ? (
            <div className="py-12 px-6 text-center rounded-[28px] bg-white/50 border-2 border-dashed border-loop-cream-dim">
              <p className="text-sm font-bold text-loop-ink-soft">{t.empty}</p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {titles.map((title) => {
                const isEditing = editingId === title.id;
                const isBusy = busyId === title.id;
                return (
                  <li
                    key={title.id}
                    className="flex items-center justify-between gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3 transition-colors hover:bg-white"
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitRename(title.id);
                        }}
                        className="flex items-center gap-2 flex-1 min-w-0"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingName}
                          disabled={isBusy}
                          onChange={(e) => {
                            setEditingName(e.target.value);
                            setError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") cancelEditing();
                          }}
                          className={`${inputClass} !min-h-9 !py-1 text-sm flex-1`}
                          maxLength={60}
                        />
                        <button
                          type="submit"
                          disabled={isBusy || !editingName.trim()}
                          aria-label={t.save ?? dict.dashboard.ui.save ?? "Save"}
                          className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-green text-white flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50"
                        >
                          {icons.check}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={cancelEditing}
                          aria-label={t.cancel ?? "Cancel"}
                          className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky flex items-center justify-center transition active:scale-95 cursor-pointer"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </form>
                    ) : (
                      <>
                        <span className="flex items-center gap-3 min-w-0">
                          <span className="w-11 h-11 rounded-2xl bg-loop-sky text-loop-navy flex items-center justify-center shrink-0">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" />
                            </svg>
                          </span>
                          <span className="text-[15px] font-extrabold text-loop-navy truncate">{title.name}</span>
                          {/* Work-type badge per title (local mapping, Job Titles ⇄ Type of Work tab). */}
                          <select
                            value={titleWorkTypes[title.id] ?? ""}
                            disabled={isBusy}
                            onChange={(e) => setWorkType(title.id, e.target.value)}
                            aria-label={`${tForm.workType}: ${title.name}`}
                            className="admin-focus shrink-0 min-h-11 rounded-full border-0 bg-loop-cream-dim text-xs font-extrabold text-loop-navy px-3.5 cursor-pointer focus:outline-none focus:ring-2 focus:ring-loop-orange/40"
                          >
                            <option value="" disabled hidden>
                              —
                            </option>
                            {workTypes.map((wt) => (
                              <option key={wt.value} value={wt.value}>
                                {wt.name}
                              </option>
                            ))}
                          </select>
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEditing(title)}
                            aria-label={`${t.edit ?? "Edit"}: ${title.name}`}
                            className="admin-focus w-11 h-11 rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50"
                          >
                            {icons.pencil}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => submitDelete(title.id)}
                            aria-label={`${t.delete}: ${title.name}`}
                            className="admin-focus w-11 h-11 rounded-full bg-loop-cream-dim text-loop-coral hover:bg-loop-coral hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50"
                          >
                            {icons.trash}
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {/* Type of Work Tab — company-managed list (UI store): add, rename, delete. */}
      {tab === "workTypes" && (
        <>
          <form
            onSubmit={submitWorkTypeAdd}
            className="flex gap-2 mb-1.5"
          >
            <input
              type="text"
              data-autofocus
              value={wtValue}
              disabled={wtBusy === "add"}
              onChange={(e) => {
                setWtValue(e.target.value);
                setWtError(null);
              }}
              placeholder={t.workTypeAdd}
              aria-label={t.workTypeAdd}
              className={`${inputClass} flex-1`}
              maxLength={60}
            />
            <button
              type="submit"
              disabled={wtBusy === "add" || !wtValue.trim()}
              aria-label={t.workTypeAdd}
              className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy flex items-center justify-center shadow-[0_10px_24px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {wtBusy === "add" ? (
                <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                </svg>
              )}
            </button>
          </form>
          <p role="alert" className={`text-xs mt-1 mb-4 min-h-4 ${wtError ? "text-loop-coral" : ""}`}>
            {wtError ?? ""}
          </p>

          {workTypes.length === 0 ? (
            <div className="py-12 px-6 text-center rounded-[28px] bg-white/50 border-2 border-dashed border-loop-cream-dim">
              <p className="text-sm font-bold text-loop-ink-soft">{t.workTypeEmpty}</p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {workTypes.map((wt) => {
                const isEditing = wtEditing === wt.value;
                const isBusy = wtBusy === wt.value;
                const usedBy = titlesByWorkType.get(wt.value) ?? [];
                return (
                  <li key={wt.value} className="flex items-center gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3 hover:bg-white transition-colors">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitWorkTypeRename(wt.value);
                        }}
                        className="flex items-center gap-2 flex-1 min-w-0"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={wtEditingName}
                          disabled={isBusy}
                          onChange={(e) => {
                            setWtEditingName(e.target.value);
                            setWtError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setWtEditing(null);
                              setWtEditingName("");
                            }
                          }}
                          className={`${inputClass} !min-h-9 !py-1 text-sm flex-1`}
                          maxLength={60}
                        />
                        <button
                          type="submit"
                          disabled={isBusy || !wtEditingName.trim()}
                          aria-label={t.save ?? dict.dashboard.ui.save ?? "Save"}
                          className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-green text-white flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50"
                        >
                          {icons.check}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setWtEditing(null);
                            setWtEditingName("");
                          }}
                          aria-label={t.cancel ?? "Cancel"}
                          className="admin-focus shrink-0 w-11 h-11 rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky flex items-center justify-center transition active:scale-95 cursor-pointer"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </form>
                    ) : (
                      <>
                        <span
                          className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 text-white text-xs font-black"
                          style={{ backgroundColor: wt.color }}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                          </svg>
                        </span>
                        <span className="text-[15px] font-extrabold text-loop-navy flex-1 truncate">{wt.name}</span>
                        {usedBy.length > 0 && (
                          <span className="text-[10px] font-semibold text-loop-ink-soft truncate max-w-40" title={usedBy.join(", ")}>
                            {usedBy.join(", ")}
                          </span>
                        )}
                        <span
                          className="text-xs font-bold px-2 py-0.5 rounded-full shrink-0"
                          style={{ color: wt.color, backgroundColor: `color-mix(in srgb, ${wt.color} 12%, white)` }}
                        >
                          {wt.value}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setWtEditing(wt.value);
                            setWtEditingName(wt.name);
                            setWtError(null);
                          }}
                          aria-label={`${t.edit ?? "Edit"}: ${wt.name}`}
                          className="admin-focus w-11 h-11 rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {icons.pencil}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => submitWorkTypeDelete(wt)}
                          aria-label={`${t.delete}: ${wt.name}`}
                          className="admin-focus w-11 h-11 rounded-full bg-loop-cream-dim text-loop-coral hover:bg-loop-coral hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {icons.trash}
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
