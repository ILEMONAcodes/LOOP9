"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { VehicleAssignment, VehicleRow } from "@/lib/api/types";
import {
  assignVehicleAction,
  deleteVehicleAction,
  endVehicleAssignmentAction,
  saveVehicleAction,
} from "@/lib/actions/fleet";
import { fetchJson } from "@/lib/usePolling";
import { useMe } from "../components/Providers";
import { Card, ConfirmDialog, Field, Modal, buttonClass, icons, inputClass, interpolate } from "../components/ui";

const today = () => new Date().toISOString().slice(0, 10);

/** Company vehicles (owner edits) and who drives which one (owner/manager assign). */
export function VehiclesTab({
  users,
  onSuccess,
  onError,
}: {
  users: { id: string; name: string }[];
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { locale, dict } = useI18n();
  const me = useMe();
  const t = dict.dashboard.settings.vehicles;
  const ui = dict.dashboard.ui;
  const isOwner = me.role === "owner";
  const userName = (id: string | null) => (id ? (users.find((u) => u.id === id)?.name ?? "—") : "—");
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const fmt = (d: string) => date.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));

  const [vehicles, setVehicles] = useState<VehicleRow[] | null>(null);
  const [editing, setEditing] = useState<VehicleRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<VehicleRow | null>(null);
  const [assigning, setAssigning] = useState<VehicleRow | null>(null);

  const load = useCallback(
    () =>
      fetchJson<VehicleRow[]>("/api/vehicles")
        .then(setVehicles)
        .catch((e: { code?: string }) => onError(errorMessage(dict.errors, e.code ?? "UNKNOWN"))),
    [dict.errors, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const done = (msg: string) => {
    onSuccess(msg);
    void load();
  };

  return (
    <Card
      title={t.title}
      description={isOwner ? t.description : t.descriptionManager}
      actions={
        isOwner && (
          <button type="button" onClick={() => setEditing("new")} className={buttonClass.primary}>
            {icons.plus}
            {t.add}
          </button>
        )
      }
    >
      {vehicles === null ? (
        <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
      ) : vehicles.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.empty}</p>
      ) : (
        <ul className="space-y-2.5">
          {vehicles.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-loop-navy px-2.5 py-1 font-mono text-sm font-black tracking-wider text-loop-cream">{v.plate}</span>
                  {v.label && <span className="font-extrabold text-[15px]">{v.label}</span>}
                </p>
                <p className="text-[13px] font-semibold text-loop-ink-soft mt-1.5">
                  {v.assigned_user_id
                    ? `${t.driver}: ${userName(v.assigned_user_id)}${v.valid_to ? ` (${t.until} ${fmt(v.valid_to)})` : ""}`
                    : t.unassigned}
                </p>
              </div>
              <button type="button" onClick={() => setAssigning(v)} className={buttonClass.secondary}>
                {t.assignments}
              </button>
              {isOwner && (
                <>
                  <button type="button" onClick={() => setEditing(v)} aria-label={`${ui.edit} ${v.plate}`} className={`${buttonClass.quiet} !px-3.5`}>
                    {icons.pencil}
                  </button>
                  <button type="button" onClick={() => setDeleting(v)} aria-label={`${ui.delete} ${v.plate}`} className={`${buttonClass.quiet} !px-3.5 !text-loop-coral`}>
                    {icons.trash}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <VehicleFormModal
        key={editing === "new" ? "new" : (editing?.id ?? "closed")}
        vehicle={editing}
        onClose={() => setEditing(null)}
        onSave={async (input) => {
          const res = await saveVehicleAction(editing === "new" || !editing ? null : editing.id, input);
          if (!res.ok) return onError(errorMessage(dict.errors, res.code));
          setEditing(null);
          done(t.saved);
        }}
      />

      {assigning && (
        <AssignmentsModal
          vehicle={assigning}
          users={users}
          fmt={fmt}
          onClose={() => setAssigning(null)}
          onChanged={(msg) => done(msg)}
          onError={(code) => onError(errorMessage(dict.errors, code))}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={interpolate(t.confirmDelete, { plate: deleting?.plate ?? "" })}
        confirmLabel={ui.delete}
        cancelLabel={ui.cancel}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          const res = await deleteVehicleAction(target.id);
          if (!res.ok) return onError(errorMessage(dict.errors, res.code));
          done(t.deleted);
        }}
      />
    </Card>
  );
}

function VehicleFormModal({
  vehicle,
  onClose,
  onSave,
}: {
  vehicle: VehicleRow | "new" | null;
  onClose: () => void;
  onSave: (input: { plate: string; label: string }) => Promise<void>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.settings.vehicles;
  const ui = dict.dashboard.ui;
  const existing = vehicle && vehicle !== "new" ? vehicle : null;
  const [form, setForm] = useState({ plate: existing?.plate ?? "", label: existing?.label ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const plate = form.plate.trim().toUpperCase();
    if (!plate) {
      setErrors({ plate: dict.errors.VALIDATION || "License plate is required." });
      return;
    }
    setSaving(true);
    await onSave({ plate, label: form.label.trim() });
    setSaving(false);
  };

  return (
    <Modal open={vehicle !== null} onClose={onClose} closeLabel={ui.close} title={existing ? t.editTitle : t.add}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Field label={t.plate} error={errors.plate}>
          {(id) => (
            <input
              id={id}
              required
              maxLength={30}
              value={form.plate}
              aria-invalid={Boolean(errors.plate)}
              onChange={(e) => {
                setForm({ ...form, plate: e.target.value.toUpperCase() });
                if (errors.plate) setErrors((prev) => ({ ...prev, plate: undefined! }));
              }}
              className={`${inputClass} uppercase`}
            />
          )}
        </Field>
        <Field label={t.label} hint={t.labelHint}>
          {(id) => (
            <input
              id={id}
              maxLength={120}
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.quiet} flex-1`}>
            {ui.cancel}
          </button>
          <button type="submit" disabled={saving} className={`${buttonClass.primary} flex-1 inline-flex items-center justify-center gap-2`}>
            {saving && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{ui.save}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AssignmentsModal({
  vehicle,
  users,
  fmt,
  onClose,
  onChanged,
  onError,
}: {
  vehicle: VehicleRow;
  users: { id: string; name: string }[];
  fmt: (d: string) => string;
  onClose: () => void;
  onChanged: (msg: string) => void;
  onError: (code: string) => void;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.settings.vehicles;
  const ui = dict.dashboard.ui;
  const [rows, setRows] = useState<VehicleAssignment[] | null>(null);
  const [form, setForm] = useState({ userId: "", validFrom: today(), validTo: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      fetchJson<VehicleAssignment[]>(`/api/vehicles/${vehicle.id}/assignments`)
        .then(setRows)
        .catch((e: { code?: string }) => onError(e.code ?? "UNKNOWN")),
    [vehicle.id, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const assign = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.userId) nextErrors.userId = "Please select a driver.";
    if (!form.validFrom) nextErrors.validFrom = "Start date is required.";
    if (form.validFrom && form.validTo && form.validTo < form.validFrom) {
      nextErrors.validTo = "End date must be on or after start date.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setBusy(true);
    const res = await assignVehicleAction(vehicle.id, form);
    setBusy(false);
    if (!res.ok) return onError(res.code);
    setForm({ userId: "", validFrom: today(), validTo: "" });
    void load();
    onChanged(t.assigned);
  };

  const end = async (a: VehicleAssignment) => {
    setBusy(true);
    // An assignment that starts in the future ends the day it starts.
    const validTo = a.valid_from.slice(0, 10) > today() ? a.valid_from.slice(0, 10) : today();
    const res = await endVehicleAssignmentAction(vehicle.id, a.id, validTo);
    setBusy(false);
    if (!res.ok) return onError(res.code);
    void load();
    onChanged(t.ended);
  };

  return (
    <Modal open onClose={onClose} closeLabel={ui.close} title={interpolate(t.assignmentsTitle, { plate: vehicle.plate })} maxWidth="max-w-lg">
      <div className="space-y-5">
        {rows === null ? (
          <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
        ) : rows.length === 0 ? (
          <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.noAssignments}</p>
        ) : (
          <ul className="space-y-2.5">
            {rows.map((a) => {
              const open = !a.valid_to || a.valid_to.slice(0, 10) >= today();
              return (
                <li key={a.id} className="flex items-center gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-extrabold truncate">
                      {a.first_name} {a.last_name}
                    </p>
                    <p className="text-xs text-loop-ink-soft">
                      {fmt(a.valid_from)} – {a.valid_to ? fmt(a.valid_to) : t.openEnded}
                    </p>
                  </div>
                  {open && (
                    <button type="button" disabled={busy} onClick={() => end(a)} className={buttonClass.secondary}>
                      {t.end}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <form onSubmit={assign} noValidate className="space-y-3 border-t-2 border-loop-cream-dim/70 pt-5">
          <p className="loop-display text-lg">{t.newAssignment}</p>
          <Field label={t.driver} error={errors.userId}>
            {(id) => (
              <select
                id={id}
                required
                value={form.userId}
                aria-invalid={Boolean(errors.userId)}
                onChange={(e) => {
                  setForm({ ...form, userId: e.target.value });
                  if (errors.userId) setErrors((prev) => ({ ...prev, userId: undefined! }));
                }}
                className={inputClass}
              >
                <option value="">—</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <Field label={t.from} error={errors.validFrom}>
              {(id) => (
                <input
                  id={id}
                  type="date"
                  required
                  value={form.validFrom}
                  aria-invalid={Boolean(errors.validFrom)}
                  onChange={(e) => {
                    setForm({ ...form, validFrom: e.target.value });
                    if (errors.validFrom) setErrors((prev) => ({ ...prev, validFrom: undefined! }));
                  }}
                  className={inputClass}
                />
              )}
            </Field>
            <Field label={t.to} hint={t.toHint} error={errors.validTo}>
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min={form.validFrom}
                  value={form.validTo}
                  aria-invalid={Boolean(errors.validTo)}
                  onChange={(e) => {
                    setForm({ ...form, validTo: e.target.value });
                    if (errors.validTo) setErrors((prev) => ({ ...prev, validTo: undefined! }));
                  }}
                  className={inputClass}
                />
              )}
            </Field>
          </div>
          <button type="submit" disabled={busy} className={`${buttonClass.primary} w-full flex items-center justify-center gap-2`}>
            {busy && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{t.assign}</span>
          </button>
        </form>
      </div>
    </Modal>
  );
}
