"use client";

import { useEffect, useState } from "react";

/**
 * Company work types, UI-only (localStorage): the five built-in §6A types
 * seeded as a list, add/edit/delete from the Job Titles modal second tab.
 * Values stay stable across renames so project data and title mappings keep
 * pointing at the same entry. Consumers subscribe via {@link useAllWorkTypes}.
 */

const STORAGE_KEY = "luluai:company-work-types";
export const WORK_TYPES_CHANGED_EVENT = "luluai:work-types-changed";

export interface WorkTypeEntry {
  /** Stable slug (seed values match the §6A built-ins; custom ones are slugified names). */
  value: string;
  name: string;
  /** Built-in seed — deletion is recorded as "removed" so legacy projects still resolve. */
  system: boolean;
  color: string;
}

interface StoreData {
  /** Company-added types. */
  added: { value: string; name: string }[];
  /** Display-name overrides keyed by value. */
  renamed: Record<string, string>;
  /** Deletions, recorded for built-ins so refreshes keep them hidden. Custom ones are dropped. */
  removed: string[];
}

const SEEDS: { value: string; name: string }[] = [
  { value: "wdvs", name: "WDVS" },
  { value: "painting", name: "Painting" },
  { value: "renovation", name: "Renovation" },
  { value: "demolition", name: "Demolition" },
  { value: "other", name: "Other" },
];

const PALETTE = ["#3c6ee6", "#d68936", "#0ead69", "#a30b0b", "#8f969d", "#7977fb", "#c026d3", "#12808a"];

function readStore(): StoreData {
  if (typeof window === "undefined") return { added: [], renamed: {}, removed: [] };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { added: [], renamed: {}, removed: [] };
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      renamed: parsed.renamed && typeof parsed.renamed === "object" ? parsed.renamed : {},
      removed: Array.isArray(parsed.removed) ? parsed.removed : [],
    };
  } catch {
    return { added: [], renamed: {}, removed: [] };
  }
}

function writeStore(data: StoreData) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage unavailable (private mode): the mutation still holds for this session.
  }
  window.dispatchEvent(new Event(WORK_TYPES_CHANGED_EVENT));
}

/** All work types: built-in seeds (with rename/remove overlays) + company additions. */
export function listAllWorkTypes(): WorkTypeEntry[] {
  const store = readStore();
  const seeds: WorkTypeEntry[] = SEEDS.filter((s) => !store.removed.includes(s.value)).map((s, i) => ({
    ...s,
    name: store.renamed[s.value] ?? s.name,
    system: true,
    color: PALETTE[i % PALETTE.length],
  }));
  const added: WorkTypeEntry[] = store.added.map((a, i) => ({
    ...a,
    system: false,
    color: PALETTE[(SEEDS.length + i) % PALETTE.length],
  }));
  return [...seeds, ...added];
}

export function addCompanyWorkType(name: string): { ok: true } | { ok: false; reason: "dupe" | "invalid" } {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) return { ok: false, reason: "invalid" };
  const store = readStore();
  const value = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!value) return { ok: false, reason: "invalid" };
  const all = listAllWorkTypes();
  if (all.some((w) => w.value === value || w.name.toLowerCase() === trimmed.toLowerCase())) {
    return { ok: false, reason: "dupe" };
  }
  writeStore({ ...store, added: [...store.added, { value, name: trimmed }] });
  return { ok: true };
}

export function renameCompanyWorkType(value: string, name: string): { ok: true } | { ok: false; reason: "invalid" | "dupe" } {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) return { ok: false, reason: "invalid" };
  const store = readStore();
  const all = listAllWorkTypes();
  if (all.some((w) => w.value !== value && w.name.toLowerCase() === trimmed.toLowerCase())) {
    return { ok: false, reason: "dupe" };
  }
  writeStore({ ...store, renamed: { ...store.renamed, [value]: trimmed } });
  return { ok: true };
}

/** Removes a type. Callers block on use; seeds get a removal overlay, custom names vanish. */
export function removeCompanyWorkType(value: string) {
  const store = readStore();
  writeStore({
    added: store.added.filter((a) => a.value !== value),
    removed: SEEDS.some((s) => s.value === value) ? [...store.removed, value] : store.removed,
    renamed: { ...store.renamed },
  });
}

/** Everything about a value (built-ins + added), for badges. */
export function findWorkTypeDef(value: string): WorkTypeEntry | undefined {
  return listAllWorkTypes().find((w) => w.value === value);
}

/** React hook: present the current list, re-render on store changes. */
export function useAllWorkTypes(): WorkTypeEntry[] {
  const [list, setList] = useState(() => listAllWorkTypes());

  useEffect(() => {
    const sync = () => setList(listAllWorkTypes());
    window.addEventListener(WORK_TYPES_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WORK_TYPES_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return list;
}
