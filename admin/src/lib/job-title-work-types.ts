"use client";

/**
 * localStorage key for the job-title ↔ work-type mapping (local-only). Values
 * reference company work types (lib/company-work-types.ts): built-in §6A slugs
 * or slugs of company-added entries.
 */
const STORAGE_KEY = "luluai:jobTitle-workTypes";

export type TitleWorkTypeMap = Record<string, string>;

/** Read the mapping; safe on the server (empty) and on first visit. */
export function readTitleWorkTypes(): TitleWorkTypeMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as TitleWorkTypeMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Merge one title's work type and persist. */
export function setTitleWorkType(titleId: string, workType: string | "") {
  const map = readTitleWorkTypes();
  if (workType) map[titleId] = workType;
  else delete map[titleId];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage unavailable (private mode): the session-local state still holds it.
  }
}
