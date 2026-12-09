"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { CostRate } from "@/lib/api/types";
import { saveCostRateAction } from "@/lib/actions/users";
import { fetchJson } from "@/lib/usePolling";
import { Field, Modal, buttonClass, icons, inputClass } from "./ui";

const EMPTY = { labor: "", travel: "", validFrom: new Date().toISOString().slice(0, 10), validTo: "" };

/** Owner-only hourly cost rates used by job-costing exports. */
export function CostRatesModal({
  userId,
  name,
  onClose,
  onSaved,
  onError,
}: {
  userId: string;
  name: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.employeeTimesheet.costRates;
  const ui = dict.dashboard.ui;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const fmt = (d: string) => date.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));

  const [rates, setRates] = useState<CostRate[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      fetchJson<CostRate[]>(`/api/employees/${userId}/cost-rates`)
        .then(setRates)
        .catch((e: { code?: string }) => onError(errorMessage(dict.errors, e.code ?? "UNKNOWN"))),
    [userId, dict.errors, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const edit = (r: CostRate) => {
    setEditingId(r.id);
    setForm({
      labor: String(Number(r.labor_rate_per_hour)),
      travel: String(Number(r.travel_rate_per_hour)),
      validFrom: r.valid_from.slice(0, 10),
      validTo: r.valid_to?.slice(0, 10) ?? "",
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await saveCostRateAction(userId, editingId, {
      laborRatePerHour: Math.round(Number(form.labor.replace(",", ".")) * 100) / 100,
      travelRatePerHour: Math.round(Number(form.travel.replace(",", ".")) * 100) / 100,
      validFrom: form.validFrom,
      validTo: form.validTo || null,
    });
    setSaving(false);
    if (!res.ok) return onError(errorMessage(dict.errors, res.code));
    setEditingId(null);
    setForm(EMPTY);
    onSaved(t.saved);
    void load();
  };

  return (
    <Modal open onClose={onClose} closeLabel={ui.close} title={`${t.title} · ${name}`} maxWidth="max-w-lg">
      <div className="space-y-5">
        <p className="text-xs text-gray-500 text-center -mt-3">{t.hint}</p>
        {rates === null ? (
          <p className="text-sm text-gray-500">{dict.common.loading}</p>
        ) : rates.length === 0 ? (
          <p className="text-sm text-[#b46c1f] bg-[#d68936]/12 rounded-lg px-3 py-2">{t.none}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {rates.map((r) => (
              <li key={r.id} className="py-2 flex items-center gap-3">
                <div className="flex-1 min-w-0 text-sm">
                  <p className="font-semibold">
                    {t.labor} {money.format(Number(r.labor_rate_per_hour))} · {t.travel} {money.format(Number(r.travel_rate_per_hour))}
                  </p>
                  <p className="text-xs text-gray-500">
                    {fmt(r.valid_from)} – {r.valid_to ? fmt(r.valid_to) : t.openEnded}
                  </p>
                </div>
                <button type="button" onClick={() => edit(r)} aria-label={ui.edit} className={`${buttonClass.secondary} px-3`}>
                  {icons.pencil}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={submit} className="space-y-3 border-t border-gray-100 pt-4">
          <p className="text-xs font-semibold text-gray-600">{editingId ? t.editRate : t.newRate}</p>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <Field label={`${t.labor} (€/h)`}>
              {(id) => <input id={id} required inputMode="decimal" value={form.labor} onChange={(e) => setForm({ ...form, labor: e.target.value })} className={inputClass} />}
            </Field>
            <Field label={`${t.travel} (€/h)`}>
              {(id) => <input id={id} required inputMode="decimal" value={form.travel} onChange={(e) => setForm({ ...form, travel: e.target.value })} className={inputClass} />}
            </Field>
            <Field label={t.from}>
              {(id) => <input id={id} type="date" required value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} className={inputClass} />}
            </Field>
            <Field label={t.to} hint={t.toHint}>
              {(id) => <input id={id} type="date" min={form.validFrom} value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} className={inputClass} />}
            </Field>
          </div>
          <div className="flex gap-3">
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(EMPTY);
                }}
                className={`${buttonClass.secondary} flex-1`}
              >
                {ui.cancel}
              </button>
            )}
            <button type="submit" disabled={saving} className={`${buttonClass.primary} flex-1`}>
              {ui.save}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
