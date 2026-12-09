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
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={ui.search} aria-label={ui.search} className={`${inputClass} mb-3 sm:max-w-xs`} />
      {clients === null ? (
        <p className="text-sm text-gray-500">{dict.common.loading}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-gray-500">{t.empty}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.map((c) => (
            <li key={c.id} className="py-3 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm truncate">{c.name}</p>
                {c.external_ref && <p className="text-xs text-gray-500">{t.externalRef}: {c.external_ref}</p>}
              </div>
              <button type="button" onClick={() => setEditing(c)} aria-label={`${ui.edit} ${c.name}`} className={`${buttonClass.secondary} px-3`}>
                {icons.pencil}
              </button>
              <button type="button" onClick={() => setDeleting(c)} aria-label={`${ui.delete} ${c.name}`} className={`${buttonClass.secondary} px-3 text-[#a30b0b]`}>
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
          <button type="button" onClick={onClose} className={`${buttonClass.secondary} flex-1`}>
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
