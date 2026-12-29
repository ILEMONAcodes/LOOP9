"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ClientRow } from "@/lib/api/types";
import { createClientAction } from "@/lib/actions/projects";
import { deleteClientAction, updateClientAction } from "@/lib/actions/fleet";
import { fetchJson } from "@/lib/usePolling";
import { Card, ConfirmDialog, Field, Modal, buttonClass, icons, inputClass, interpolate } from "../components/ui";

export function ClientsTab({ onSuccess, onError }: { onSuccess: (msg: string) => void; onError: (msg: string) => void }) {
  const { dict } = useI18n();
  const t = dict.dashboard.settings.clients;
  const ui = dict.dashboard.ui;
  const [clients, setClients] = useState<ClientRow[] | null>(null);
  const [editing, setEditing] = useState<ClientRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<ClientRow | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(
    () =>
      fetchJson<ClientRow[]>("/api/clients")
        .then(setClients)
        .catch((e: { code?: string }) => onError(errorMessage(dict.errors, e.code ?? "UNKNOWN"))),
    [dict.errors, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const list = (clients ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || (c.external_ref ?? "").toLowerCase().includes(q));

  return (
    <Card
      title={t.title}
      description={t.description}
      actions={
        <button type="button" onClick={() => setEditing("new")} className={buttonClass.primary}>
          {icons.plus}
          {t.add}
        </button>
      }
    >
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={ui.search} aria-label={ui.search} className={`${inputClass} !rounded-full mb-4 sm:max-w-xs`} />
      {clients === null ? (
        <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
      ) : list.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.empty}</p>
      ) : (
        <ul className="space-y-2.5">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5">
              <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-loop-sky font-black text-loop-navy">
                {c.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-[15px] truncate">{c.name}</p>
                {c.external_ref && (
                  <p className="mt-1">
                    <span className="rounded-full bg-loop-navy px-2.5 py-0.5 text-[11px] font-black text-loop-cream">
                      {t.externalRef}: {c.external_ref}
                    </span>
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setEditing(c)} aria-label={`${ui.edit} ${c.name}`} className={`${buttonClass.quiet} !px-3.5`}>
                {icons.pencil}
              </button>
              <button type="button" onClick={() => setDeleting(c)} aria-label={`${ui.delete} ${c.name}`} className={`${buttonClass.quiet} !px-3.5 !text-loop-coral`}>
                {icons.trash}
              </button>
            </li>
          ))}
        </ul>
      )}

      <ClientFormModal
        key={editing === "new" ? "new" : (editing?.id ?? "closed")}
        client={editing}
        onClose={() => setEditing(null)}
        onSave={async (input) => {
          const res =
            editing === "new" || !editing
              ? await createClientAction(input.name, input.externalRef)
              : await updateClientAction(editing.id, input);
          if (!res.ok) return onError(errorMessage(dict.errors, res.code));
          setEditing(null);
          onSuccess(t.saved);
          void load();
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={interpolate(t.confirmDelete, { name: deleting?.name ?? "" })}
        body={t.deleteHint}
        confirmLabel={ui.delete}
        cancelLabel={ui.cancel}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          const res = await deleteClientAction(target.id);
          if (!res.ok) return onError(errorMessage(dict.errors, res.code));
          onSuccess(t.deleted);
          void load();
        }}
      />
    </Card>
  );
}

function ClientFormModal({
  client,
  onClose,
  onSave,
}: {
  client: ClientRow | "new" | null;
  onClose: () => void;
  onSave: (input: { name: string; externalRef: string }) => Promise<void>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.settings.clients;
  const ui = dict.dashboard.ui;
  const existing = client && client !== "new" ? client : null;
  const [form, setForm] = useState({ name: existing?.name ?? "", externalRef: existing?.external_ref ?? "" });
  const [saving, setSaving] = useState(false);

  return (
    <Modal open={client !== null} onClose={onClose} closeLabel={ui.close} title={existing ? t.editTitle : t.add}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          await onSave(form);
          setSaving(false);
        }}
      >
        <Field label={t.name}>
          {(id) => <input id={id} required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />}
        </Field>
        <Field label={t.externalRef} hint={t.externalRefHint}>
          {(id) => <input id={id} maxLength={100} value={form.externalRef} onChange={(e) => setForm({ ...form, externalRef: e.target.value })} className={inputClass} />}
        </Field>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.quiet} flex-1`}>
            {ui.cancel}
          </button>
          <button type="submit" disabled={saving} className={`${buttonClass.primary} flex-1`}>
            {ui.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
