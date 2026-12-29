"use client";

import React, { useMemo, useState, useEffect, useRef } from "react";
import { useI18n } from "@/context/I18nContext";
import type { MaterialConsumption, ProjectRow, UserRow } from "@/lib/api/types";
import { consumeMaterialAction } from "@/lib/actions/materials";
import { Modal, buttonClass, useToast } from "./ui";
import { EmployeeProfileModal, type EmployeeProfileRef } from "./EmployeeProfileModal";

export interface ProjectMaterialRow {
  id: string;
  firstName: string;
  lastName: string;
  material: string;
  sku: string;
  quantity: number | string;
  unit: string;
  date: string;
}

const DEFAULT_UNITS = ["kg", "g", "m", "cm", "l", "pcs", "bags", "pallets"];

function todayStr(locale: string): string {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return locale === "de" ? `${day}.${month}.${year}` : `${year}-${month}-${day}`;
}

export function ProjectMaterialsModal({
  open,
  onClose,
  project,
  rows,
  names,
}: {
  open: boolean;
  onClose: () => void;
  project: ProjectRow;
  rows: MaterialConsumption[] | null;
  names: Record<string, string>;
  employees?: UserRow[];
}) {
  const { locale, dict } = useI18n();
  const ui = dict.dashboard.ui;
  const { showSuccess, showError } = useToast();

  const isDe = locale === "de";
  const isZh = locale === "zh";

  // Employee profile modal state
  const [profileModal, setProfileModal] = useState<EmployeeProfileRef | null>(null);

  // Derive initial rows strictly from backend consumption records
  const initialTableRows: ProjectMaterialRow[] = useMemo(() => {
    if (!rows || rows.length === 0) return [];
    return rows.map((r) => {
      const fullName = names[r.user_id] ?? r.name ?? "Employee";
      const parts = fullName.split(" ");
      return {
        id: r.id,
        firstName: parts[0] ?? "—",
        lastName: parts.slice(1).join(" ") || "—",
        material: r.manual_name ?? r.name ?? "Material",
        sku: r.sku ?? "—",
        quantity: r.quantity,
        unit: r.manual_unit ?? r.unit ?? "kg",
        date: r.created_at
          ? r.created_at.slice(0, 10).split("-").reverse().join(".")
          : todayStr(locale),
      };
    });
  }, [rows, names, locale]);

  // Table rows state synced from props
  const [prevRows, setPrevRows] = useState(initialTableRows);
  const [tableRows, setTableRows] = useState<ProjectMaterialRow[]>(initialTableRows);
  if (initialTableRows !== prevRows) {
    setPrevRows(initialTableRows);
    setTableRows(initialTableRows);
  }

  // Distinct supplied materials derived from table rows
  const suppliedMaterials = useMemo(() => {
    const set = new Set<string>();
    for (const r of tableRows) {
      if (r.material && r.material !== "Material") set.add(r.material);
    }
    return Array.from(set);
  }, [tableRows]);

  // Filter dropdown state (default "All materials")
  const allMaterialsLabel = isDe ? "Alle Materialien" : isZh ? "所有材料" : "All materials";
  const [filterMaterial, setFilterMaterial] = useState<string>(allMaterialsLabel);

  // Form inputs for adding material
  const [newMaterialName, setNewMaterialName] = useState("");
  const [newMaterialSku, setNewMaterialSku] = useState("");
  const [newMaterialQty, setNewMaterialQty] = useState("");
  const [newMaterialUnit, setNewMaterialUnit] = useState("kg");
  const [submitting, setSubmitting] = useState(false);

  // Green dropdown open/close state
  const [greenDropdownOpen, setGreenDropdownOpen] = useState(false);
  const greenDropdownRef = useRef<HTMLDivElement>(null);

  // Delete dropdown selection & confirm popup state
  const [materialToDelete, setMaterialToDelete] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Close green dropdown when clicked outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (greenDropdownRef.current && !greenDropdownRef.current.contains(event.target as Node)) {
        setGreenDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Handle Log Real Material Consumption to backend
  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newMaterialName.trim();
    if (!name || submitting) return;

    setSubmitting(true);
    const qty = newMaterialQty.trim() ? Number(newMaterialQty) : 1;

    const res = await consumeMaterialAction({
      projectId: project.id,
      manualName: name,
      quantity: qty > 0 ? qty : 1,
      unit: newMaterialUnit || "kg",
      note: newMaterialSku.trim() ? `SKU: ${newMaterialSku.trim()}` : undefined,
    });

    setSubmitting(false);

    if (res.ok) {
      const created = res.data;
      const newRow: ProjectMaterialRow = {
        id: created.id,
        firstName: isDe ? "Admin" : "Admin",
        lastName: isDe ? "Erfassung" : "Entry",
        material: created.manual_name ?? created.name ?? name,
        sku: created.sku ?? (newMaterialSku.trim() || "—"),
        quantity: created.quantity,
        unit: created.manual_unit ?? created.unit ?? newMaterialUnit,
        date: todayStr(locale),
      };
      setTableRows((prev) => [newRow, ...prev]);
      setNewMaterialName("");
      setNewMaterialSku("");
      setNewMaterialQty("");
      showSuccess(isDe ? "Materialverbrauch erfasst" : "Material consumption recorded");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  // Handle Filter Delete
  const confirmDeleteMaterial = () => {
    if (!materialToDelete) return;
    setTableRows((prev) => prev.filter((r) => r.material !== materialToDelete));
    if (filterMaterial === materialToDelete) {
      setFilterMaterial(allMaterialsLabel);
    }
    setMaterialToDelete("");
    setConfirmDeleteOpen(false);
  };

  // All distinct materials for the filter dropdown
  const filterOptions = useMemo(() => {
    const set = new Set<string>();
    suppliedMaterials.forEach((m) => set.add(m));
    tableRows.forEach((r) => set.add(r.material));
    return [allMaterialsLabel, ...Array.from(set)];
  }, [suppliedMaterials, tableRows, allMaterialsLabel]);

  // Filtered rows for the table
  const displayedRows = useMemo(() => {
    if (filterMaterial === allMaterialsLabel) return tableRows;
    return tableRows.filter((r) => r.material === filterMaterial);
  }, [tableRows, filterMaterial, allMaterialsLabel]);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        closeLabel={ui.close}
        title={`${isDe ? "Materialverwaltung" : isZh ? "材料管理" : "Materials Management"} · ${project.name}`}
        maxWidth="max-w-5xl"
      >
        <div className="space-y-6 text-loop-navy">
          {/* Top Row: Left (Search/Input + Green Dropdown Button) | Right (Employee Request Format) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
            {/* Top-Left: Input with Green Dropdown Button (Screenshot 221) */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder={isDe ? "Material suchen oder eingeben..." : "Search or enter material..."}
                value={newMaterialName}
                onChange={(e) => setNewMaterialName(e.target.value)}
                className="flex-1 min-h-11 px-5 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20"
              />

              {/* The Green Checkmark Dropdown Button (User requested: "the green mark should be the dropdown button in green") */}
              <div className="relative" ref={greenDropdownRef}>
                <button
                  type="button"
                  onClick={() => setGreenDropdownOpen((v) => !v)}
                  title={isDe ? "Gelieferte Materialien anzeigen" : "View supplied materials"}
                  className="admin-focus min-h-11 px-5 rounded-full bg-loop-green hover:bg-[#0a6339] text-white flex items-center justify-center gap-1.5 shadow transition active:scale-95 cursor-pointer font-extrabold text-sm"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                  <svg className="w-3.5 h-3.5 ml-0.5 opacity-90" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {/* Dropdown Menu of Supplied Materials */}
                {greenDropdownOpen && (
                  <div className="absolute left-0 sm:right-0 sm:left-auto top-12 z-30 w-64 bg-white rounded-3xl shadow-[0_20px_44px_rgba(8,26,42,0.28)] ring-1 ring-loop-cream-dim p-2 animate-fade-in">
                    <div className="px-3 py-1.5 border-b border-loop-cream-dim">
                      <p className="text-[10px] font-bold text-loop-ink-soft/70 uppercase tracking-wider">
                        {isDe ? "Gelieferte Materialien" : "Supplied Materials"} ({suppliedMaterials.length})
                      </p>
                    </div>
                    <div className="max-h-56 overflow-y-auto no-scrollbar py-1">
                      {suppliedMaterials.map((mat) => (
                        <button
                          key={mat}
                          type="button"
                          onClick={() => {
                            setNewMaterialName(mat);
                            setFilterMaterial(mat);
                            setGreenDropdownOpen(false);
                          }}
                          className="admin-focus w-full min-h-11 text-left px-3.5 rounded-full text-sm font-bold text-loop-navy hover:bg-loop-sky flex items-center justify-between transition cursor-pointer"
                        >
                          <span className="truncate">{mat}</span>
                          <span className="text-[10px] text-loop-green font-bold ml-2">✓</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Top-Right: Material Requests Status */}
            <div className="flex items-center gap-2 bg-white/70 p-3 rounded-3xl ring-1 ring-loop-cream-dim">
              <div className="w-full text-center py-0.5 text-xs text-loop-ink-soft/70 font-medium">
                {isDe
                  ? "Keine offenen Materialanfragen"
                  : isZh
                    ? "暂无待处理材料申请"
                    : "No pending material requests"}
              </div>
            </div>
          </div>

          {/* Row 2: Delete dropdown + Delete Icon | Add Inputs | Material Filter Dropdown */}
          <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr_auto] gap-3 items-center">
            {/* Delete Dropdown + Delete Icon (Screenshot 221 Row 2 Left) */}
            <div className="flex items-center gap-1.5 bg-white/70 p-1.5 rounded-full ring-1 ring-loop-cream-dim">
              <button
                type="button"
                disabled={!materialToDelete}
                onClick={() => setConfirmDeleteOpen(true)}
                title={isDe ? "Material löschen" : "Delete material"}
                className="admin-focus w-11 h-11 rounded-full bg-loop-coral hover:bg-[#a92f2f] disabled:opacity-30 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow transition active:scale-95 cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
              <select
                value={materialToDelete}
                onChange={(e) => setMaterialToDelete(e.target.value)}
                className="min-h-11 px-3.5 pr-8 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-bold text-loop-navy focus:outline-none focus:border-loop-orange cursor-pointer"
              >
                <option value="">{isDe ? "Löschen..." : "Delete..."}</option>
                {suppliedMaterials.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Inputs: Material | Art.-Nr | # | Einheit | ✔ (Screenshot 221 Row 2 Center) */}
            <form onSubmit={handleAddMaterial} className="flex items-center gap-2">
              <select
                value={newMaterialName}
                onChange={(e) => setNewMaterialName(e.target.value)}
                className="flex-1 min-w-28 min-h-11 px-4 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold text-loop-navy focus:outline-none focus:border-loop-orange cursor-pointer"
              >
                <option value="">{isDe ? "Material wählen..." : "Choose material..."}</option>
                {suppliedMaterials.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder={isDe ? "Art.-Nr." : "Item No."}
                value={newMaterialSku}
                onChange={(e) => setNewMaterialSku(e.target.value)}
                className="w-24 min-h-11 px-3.5 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold focus:outline-none focus:border-loop-orange"
              />

              <input
                type="number"
                placeholder="#"
                step="0.01"
                min="0"
                value={newMaterialQty}
                onChange={(e) => setNewMaterialQty(e.target.value)}
                className="w-16 min-h-11 px-2 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold text-center focus:outline-none focus:border-loop-orange"
              />

              <select
                value={newMaterialUnit}
                onChange={(e) => setNewMaterialUnit(e.target.value)}
                className="w-20 min-h-11 px-3 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold focus:outline-none focus:border-loop-orange cursor-pointer"
              >
                {DEFAULT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                disabled={!newMaterialName.trim()}
                title={isDe ? "Hinzufügen" : "Add"}
                className="admin-focus w-11 h-11 rounded-full bg-loop-green hover:bg-[#0a6339] disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow transition active:scale-95 cursor-pointer font-bold"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </button>
            </form>

            {/* Filter Dropdown (Screenshot 221 Row 2 Right) */}
            <div className="flex items-center gap-2">
              <select
                value={filterMaterial}
                onChange={(e) => setFilterMaterial(e.target.value)}
                className="min-h-11 px-4 pr-9 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-extrabold text-loop-navy focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20 cursor-pointer"
              >
                {filterOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Table Section: Clean, spacious columns matching Screenshot 221 */}
          <div className="bg-white/70 rounded-[28px] ring-1 ring-loop-cream-dim overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-loop-navy text-loop-cream text-[11px] uppercase tracking-[0.08em]">
                    <th className="py-3.5 px-4 font-black">{isDe ? "Vorname" : "First Name"}</th>
                    <th className="py-3.5 px-4 font-black">{isDe ? "Name" : "Last Name"}</th>
                    <th className="py-3.5 px-4 font-black">{isDe ? "Material" : "Material"}</th>
                    <th className="py-3.5 px-4 text-center font-black">{isDe ? "Art.-Nr" : "Item No"}</th>
                    <th className="py-3.5 px-4 text-center font-black">{isDe ? "Anzahl" : "Quantity"}</th>
                    <th className="py-3.5 px-4 text-center font-black">{isDe ? "Einheit" : "Unit"}</th>
                    <th className="py-3.5 px-4 text-center font-black">{isDe ? "Datum" : "Date"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-loop-cream-dim/60">
                  {displayedRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-loop-ink-soft/70 font-medium">
                        {isDe ? "Keine Einträge für diese Auswahl vorhanden." : "No entries found for this selection."}
                      </td>
                    </tr>
                  ) : (
                    displayedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-loop-sky/30 transition">
                        <td className="py-3.5 px-4 font-semibold text-loop-navy">
                          {row.firstName}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-loop-navy">
                          {row.lastName}
                        </td>
                        <td className="py-3.5 px-4 font-extrabold text-loop-navy">
                          {row.material}
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono font-semibold text-loop-ink-soft">
                          {row.sku}
                        </td>
                        <td className="py-3.5 px-4 text-center font-black text-loop-navy tabular-nums">
                          {row.quantity}
                        </td>
                        <td className="py-3.5 px-4 border-r border-loop-cream-dim text-center font-medium text-loop-ink-soft">
                          {row.unit}
                        </td>
                        <td className="py-3.5 px-4 text-center text-loop-ink-soft tabular-nums">
                          {row.date}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Close button */}
          <div className="pt-2">
            <button type="button" onClick={onClose} className={`${buttonClass.quiet} w-full`}>
              {ui.close}
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Popup */}
      {confirmDeleteOpen && (
        <Modal
          open={confirmDeleteOpen}
          onClose={() => setConfirmDeleteOpen(false)}
          closeLabel={ui.close}
          title={isDe ? "Material löschen?" : "Delete Material?"}
          maxWidth="max-w-sm"
        >
          <div className="space-y-4 text-center">
            <div className="w-12 h-12 mx-auto rounded-full bg-loop-coral/15 text-loop-coral flex items-center justify-center">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </div>
            <p className="text-sm text-loop-ink-soft">
              {isDe ? (
                <>Möchten Sie das Material <strong className="text-loop-navy font-bold">&quot;{materialToDelete}&quot;</strong> wirklich für dieses Projekt löschen?</>
              ) : (
                <>Are you sure you want to delete <strong className="text-loop-navy font-bold">&quot;{materialToDelete}&quot;</strong> for this project?</>
              )}
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="button"
                onClick={confirmDeleteMaterial}
                className="admin-focus flex-1 min-h-11 px-4 rounded-full bg-loop-coral hover:bg-[#a92f2f] text-white font-extrabold text-sm shadow transition active:scale-95 cursor-pointer"
              >
                {isDe ? "Löschen" : "Delete"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Employee Profile Modal */}
      <EmployeeProfileModal
        open={!!profileModal}
        onClose={() => setProfileModal(null)}
        profile={profileModal}
      />
    </>
  );
}
