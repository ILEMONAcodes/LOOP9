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
        <div className="space-y-6 text-gray-900">
          {/* Top Row: Left (Search/Input + Green Dropdown Button) | Right (Employee Request Format) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
            {/* Top-Left: Input with Green Dropdown Button (Screenshot 221) */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder={isDe ? "Material suchen oder eingeben..." : "Search or enter material..."}
                value={newMaterialName}
                onChange={(e) => setNewMaterialName(e.target.value)}
                className="flex-1 h-11 px-4 rounded-xl bg-white border border-gray-300 text-xs font-medium text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#0ead69] shadow-xs"
              />

              {/* The Green Checkmark Dropdown Button (User requested: "the green mark should be the dropdown button in green") */}
              <div className="relative" ref={greenDropdownRef}>
                <button
                  type="button"
                  onClick={() => setGreenDropdownOpen((v) => !v)}
                  title={isDe ? "Gelieferte Materialien anzeigen" : "View supplied materials"}
                  className="h-11 px-3.5 rounded-xl bg-[#0ead69] hover:bg-[#0c9a5c] text-white flex items-center justify-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer font-bold text-xs"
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
                  <div className="absolute left-0 sm:right-0 sm:left-auto top-12 z-30 w-64 bg-white rounded-2xl shadow-xl border border-gray-200 py-2 animate-in fade-in zoom-in-95 duration-100">
                    <div className="px-3 py-1.5 border-b border-gray-100">
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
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
                          className="w-full text-left px-3.5 py-2 text-xs font-semibold text-gray-800 hover:bg-emerald-50 hover:text-emerald-800 flex items-center justify-between transition cursor-pointer"
                        >
                          <span className="truncate">{mat}</span>
                          <span className="text-[10px] text-emerald-600 font-bold ml-2">✓</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Top-Right: Material Requests Status */}
            <div className="flex items-center gap-2 bg-white p-3 rounded-xl border border-gray-200 shadow-xs">
              <div className="w-full text-center py-0.5 text-xs text-gray-400 font-medium">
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
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-gray-200">
              <button
                type="button"
                disabled={!materialToDelete}
                onClick={() => setConfirmDeleteOpen(true)}
                title={isDe ? "Material löschen" : "Delete material"}
                className="w-9 h-9 rounded-lg bg-[#d01414] hover:bg-[#b01010] disabled:opacity-30 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow-xs transition active:scale-95 cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
              <select
                value={materialToDelete}
                onChange={(e) => setMaterialToDelete(e.target.value)}
                className="h-9 px-2 pr-7 rounded-lg bg-gray-50 border border-gray-200 text-xs font-semibold text-gray-700 focus:outline-none focus:ring-1 focus:ring-red-400 cursor-pointer"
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
                className="flex-1 min-w-28 h-10 px-3 rounded-xl bg-white border border-gray-300 text-xs font-medium text-gray-800 focus:outline-none focus:border-[#0ead69] cursor-pointer"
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
                className="w-24 h-10 px-2.5 rounded-xl bg-white border border-gray-300 text-xs font-medium focus:outline-none focus:border-[#0ead69]"
              />

              <input
                type="number"
                placeholder="#"
                step="0.01"
                min="0"
                value={newMaterialQty}
                onChange={(e) => setNewMaterialQty(e.target.value)}
                className="w-16 h-10 px-2 rounded-xl bg-white border border-gray-300 text-xs font-medium text-center focus:outline-none focus:border-[#0ead69]"
              />

              <select
                value={newMaterialUnit}
                onChange={(e) => setNewMaterialUnit(e.target.value)}
                className="w-20 h-10 px-2 rounded-xl bg-white border border-gray-300 text-xs font-medium focus:outline-none focus:border-[#0ead69] cursor-pointer"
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
                className="w-10 h-10 rounded-xl bg-[#0ead69] hover:bg-[#0c9a5c] disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow-sm transition active:scale-95 cursor-pointer font-bold"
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
                className="h-10 px-3.5 pr-8 rounded-xl bg-white border border-gray-300 text-xs font-bold text-gray-800 shadow-xs focus:outline-none focus:ring-2 focus:ring-[#3c6ee6]/30 cursor-pointer"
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
          <div className="bg-white rounded-2xl border border-gray-300 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#f9fafb] border-b border-gray-300 font-bold text-gray-700">
                    <th className="py-3.5 px-4 border-r border-gray-300">{isDe ? "Vorname" : "First Name"}</th>
                    <th className="py-3.5 px-4 border-r border-gray-300">{isDe ? "Name" : "Last Name"}</th>
                    <th className="py-3.5 px-4 border-r border-gray-300">{isDe ? "Material" : "Material"}</th>
                    <th className="py-3.5 px-4 border-r border-gray-300 text-center">{isDe ? "Art.-Nr" : "Item No"}</th>
                    <th className="py-3.5 px-4 border-r border-gray-300 text-center">{isDe ? "Anzahl" : "Quantity"}</th>
                    <th className="py-3.5 px-4 border-r border-gray-300 text-center">{isDe ? "Einheit" : "Unit"}</th>
                    <th className="py-3.5 px-4 text-center">{isDe ? "Datum" : "Date"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {displayedRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-gray-400 font-medium">
                        {isDe ? "Keine Einträge für diese Auswahl vorhanden." : "No entries found for this selection."}
                      </td>
                    </tr>
                  ) : (
                    displayedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-blue-50/30 transition">
                        <td className="py-3.5 px-4 border-r border-gray-200 font-medium text-gray-900">
                          {row.firstName}
                        </td>
                        <td className="py-3.5 px-4 border-r border-gray-200 font-medium text-gray-900">
                          {row.lastName}
                        </td>
                        <td className="py-3.5 px-4 border-r border-gray-200 font-bold text-gray-800">
                          {row.material}
                        </td>
                        <td className="py-3.5 px-4 border-r border-gray-200 text-center font-mono text-gray-600">
                          {row.sku}
                        </td>
                        <td className="py-3.5 px-4 border-r border-gray-200 text-center font-bold text-gray-900 tabular-nums">
                          {row.quantity}
                        </td>
                        <td className="py-3.5 px-4 border-r border-gray-200 text-center font-medium text-gray-600">
                          {row.unit}
                        </td>
                        <td className="py-3.5 px-4 text-center text-gray-500 tabular-nums">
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
            <button type="button" onClick={onClose} className={`${buttonClass.secondary} w-full`}>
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
            <div className="w-12 h-12 mx-auto rounded-full bg-red-100 text-red-600 flex items-center justify-center">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </div>
            <p className="text-sm text-gray-600">
              {isDe ? (
                <>Möchten Sie das Material <strong className="text-gray-900 font-bold">&quot;{materialToDelete}&quot;</strong> wirklich für dieses Projekt löschen?</>
              ) : (
                <>Are you sure you want to delete <strong className="text-gray-900 font-bold">&quot;{materialToDelete}&quot;</strong> for this project?</>
              )}
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className={`${buttonClass.secondary} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="button"
                onClick={confirmDeleteMaterial}
                className="flex-1 min-h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm shadow transition active:scale-95 cursor-pointer"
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
