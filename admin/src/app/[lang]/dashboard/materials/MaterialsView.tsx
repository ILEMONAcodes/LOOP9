"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { MaterialConsumption, MaterialRow } from "@/lib/api/types";
import {
  adjustMaterialStockAction,
  createMaterialAction,
  setMaterialArchivedAction,
  updateMaterialAction,
} from "@/lib/actions/materials";
import {
  Avatar,
  ConfirmDialog,
  Field,
  StatTile,
  Modal,
  PageHeader,
  Pill,
  buttonClass,
  icons,
  inputClass,
  interpolate,
  useToast,
} from "../components/ui";

type Tab = "stock" | "archived" | "usage";

export function MaterialsView({
  materials,
  archived,
  consumption,
  projects,
  users,
}: {
  materials: MaterialRow[];
  archived: MaterialRow[];
  consumption: MaterialConsumption[];
  projects: Record<string, string>;
  users: Record<string, string>;
}) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.materials;
  const { toast, showSuccess, showError } = useToast();

  const [tab, setTab] = useState<Tab>("stock");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<MaterialRow | "new" | null>(null);
  const [stockFor, setStockFor] = useState<MaterialRow | null>(null);
  const [archiveFor, setArchiveFor] = useState<MaterialRow | null>(null);

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const run = async (fn: () => Promise<{ ok: true } | { ok: false; code: string }>, successMsg: string) => {
    const res = await fn();
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return false;
    }
    showSuccess(successMsg);
    router.refresh();
    return true;
  };

  const q = query.trim().toLowerCase();
  const matches = (m: MaterialRow) =>
    !q ||
    m.name.toLowerCase().includes(q) ||
    (m.sku ?? "").toLowerCase().includes(q) ||
    (m.category ?? "").toLowerCase().includes(q);
  const list = (tab === "archived" ? archived : materials).filter(matches);
  const categories = [...new Set(materials.map((m) => m.category).filter(Boolean))] as string[];

  return (
    <div className="space-y-7 animate-fade-in">
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <button type="button" onClick={() => setEditing("new")} className={buttonClass.primary}>
            {icons.plus}
            {t.manage.add}
          </button>
        }
      />

      <div role="group" aria-label={t.title} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        <StatTile label={t.tabs.stock} value={materials.length} active={tab === "stock"} onClick={() => setTab("stock")} />
        <StatTile label={t.outOfStock} value={materials.filter((m) => Number(m.available_quantity) <= 0).length} />
        <StatTile label={t.tabs.archived} value={archived.length} active={tab === "archived"} onClick={() => setTab("archived")} />
        <StatTile label={t.tabs.usage} value={consumption.length} active={tab === "usage"} onClick={() => setTab("usage")} />
      </div>

      {tab !== "usage" && (
        <div className="space-y-4">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.search}
            aria-label={t.search}
            className={`${inputClass} border-transparent sm:max-w-md`}
          />
          {list.length === 0 ? (
            <p className="py-16 text-center text-white/60 bg-white/5 rounded-2xl border border-white/10">
              {tab === "archived" ? t.manage.archivedEmpty : t.empty}
            </p>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {list.map((m) => {
                const available = Number(m.available_quantity);
                return (
                  <li key={m.id} className="bg-white text-gray-900 rounded-2xl border border-gray-200/80 p-5 shadow-[0_6px_18px_rgba(11,18,28,0.10)] flex flex-col gap-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold leading-snug">{m.name}</p>
                        <p className="text-xs text-gray-500 mt-1 truncate">
                          {[m.sku, m.category].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </div>
                      {tab === "archived" ? (
                        <Pill tone="gray">{t.manage.archivedPill}</Pill>
                      ) : (
                        available <= 0 && <Pill tone="red">{t.outOfStock}</Pill>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between text-sm mt-auto">
                      <span className="text-2xl font-bold">
                        {number.format(available)} <span className="text-sm font-semibold text-gray-500">{m.unit}</span>
                      </span>
                      {m.unit_price !== null && (
                        <span className="text-xs text-gray-500">
                          {money.format(Number(m.unit_price))} / {m.unit}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2 pt-1 border-t border-gray-100 -mx-1 px-1">
                      {tab === "archived" ? (
                        <button
                          type="button"
                          className={`${buttonClass.secondary} flex-1`}
                          onClick={() => run(() => setMaterialArchivedAction(m.id, false), t.manage.restored)}
                        >
                          {t.manage.restore}
                        </button>
                      ) : (
                        <>
                          <button type="button" className={`${buttonClass.secondary} flex-1`} onClick={() => setStockFor(m)}>
                            {t.manage.stock}
                          </button>
                          <button
                            type="button"
                            className={`${buttonClass.secondary} px-3`}
                            onClick={() => setEditing(m)}
                            aria-label={`${dict.dashboard.ui.edit} ${m.name}`}
                            title={dict.dashboard.ui.edit}
                          >
                            {icons.pencil}
                          </button>
                          <button
                            type="button"
                            className={`${buttonClass.secondary} px-3 text-[#a30b0b]`}
                            onClick={() => setArchiveFor(m)}
                            aria-label={`${t.manage.archive} ${m.name}`}
                            title={t.manage.archive}
                          >
                            {icons.trash}
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === "usage" &&
        (consumption.length === 0 ? (
          <p className="py-16 text-center text-white/60 bg-white/5 rounded-2xl border border-white/10">{t.usage.empty}</p>
        ) : (
          <ul className="space-y-3">
            {consumption.map((c) => {
              const name = users[c.user_id] ?? c.user_id;
              return (
                <li
                  key={c.id}
                  className="bg-white text-gray-900 rounded-2xl border border-gray-200/80 p-4 sm:p-5 shadow-[0_6px_18px_rgba(11,18,28,0.10)] flex items-start gap-3"
                >
                  <Avatar name={name} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">
                      {number.format(Number(c.quantity))} {c.unit ?? c.manual_unit ?? ""} · {c.name ?? c.manual_name}
                      {c.material_id === null && <span className="ml-2"><Pill tone="gray">{t.usage.manual}</Pill></span>}
                    </p>
                    <p className="text-sm text-gray-500 truncate">
                      {t.usage.usedBy} {name}
                      {c.project_id && ` · ${t.usage.for} ${projects[c.project_id] ?? c.project_id}`}
                    </p>
                    {c.note && <p className="text-sm text-gray-600 mt-0.5">{c.note}</p>}
                    <p className="text-xs text-gray-400 mt-0.5">{dateTime.format(new Date(c.created_at))}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        ))}

      <MaterialFormModal
        key={editing === "new" ? "new" : editing ? `${editing.id}-${editing.version}` : "closed"}
        material={editing}
        categories={categories}
        onClose={() => setEditing(null)}
        onSubmit={async (input) => {
          const ok =
            editing === "new"
              ? await run(() => createMaterialAction(input), t.manage.created)
              : editing
                ? await run(() => updateMaterialAction(editing.id, editing.version, input), t.manage.updated)
                : false;
          if (ok) setEditing(null);
        }}
      />

      <StockModal
        key={stockFor ? `${stockFor.id}-${stockFor.version}` : "closed"}
        material={stockFor}
        onClose={() => setStockFor(null)}
        onSubmit={async (delta, note) => {
          if (!stockFor) return;
          const ok = await run(() => adjustMaterialStockAction(stockFor.id, delta, note), t.manage.stockSaved);
          if (ok) setStockFor(null);
        }}
      />

      <ConfirmDialog
        open={archiveFor !== null}
        title={interpolate(t.manage.confirmArchive, { name: archiveFor?.name ?? "" })}
        body={t.manage.archiveHint}
        confirmLabel={t.manage.archive}
        cancelLabel={dict.dashboard.ui.cancel}
        onCancel={() => setArchiveFor(null)}
        onConfirm={async () => {
          const target = archiveFor;
          setArchiveFor(null);
          if (target) await run(() => setMaterialArchivedAction(target.id, true), t.manage.archived);
        }}
      />
      {toast}
    </div>
  );
}

function MaterialFormModal({
  material,
  categories,
  onClose,
  onSubmit,
}: {
  material: MaterialRow | "new" | null;
  categories: string[];
  onClose: () => void;
  onSubmit: (input: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    unitPrice: number | null;
    availableQuantity: number;
  }) => Promise<void>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.materials.manage;
  const ui = dict.dashboard.ui;
  const existing = material && material !== "new" ? material : null;
  const [form, setForm] = useState({
    sku: existing?.sku ?? "",
    name: existing?.name ?? "",
    category: existing?.category ?? "",
    unit: existing?.unit ?? "",
    unitPrice: existing?.unit_price != null ? String(existing.unit_price) : "",
    availableQuantity: "0",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const update = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    const keys = Object.keys(patch);
    setErrors((prev) => {
      const next = { ...prev };
      keys.forEach((k) => delete next[k]);
      return next;
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    const name = form.name.trim();
    if (!name) {
      nextErrors.name = dict.errors.VALIDATION || "Material name is required.";
    } else if (name.length > 120) {
      nextErrors.name = "Name cannot exceed 120 characters.";
    }

    const sku = form.sku.trim();
    if (!sku) {
      nextErrors.sku = "SKU is required.";
    } else if (sku.length > 80) {
      nextErrors.sku = "SKU cannot exceed 80 characters.";
    }

    const category = form.category.trim();
    if (!category) {
      nextErrors.category = "Category is required.";
    } else if (category.length > 80) {
      nextErrors.category = "Category cannot exceed 80 characters.";
    }

    const unit = form.unit.trim();
    if (!unit) {
      nextErrors.unit = "Unit is required.";
    } else if (unit.length > 20) {
      nextErrors.unit = "Unit cannot exceed 20 characters.";
    }

    let parsedPrice: number | null = null;
    if (form.unitPrice.trim()) {
      const priceVal = Number(form.unitPrice.trim().replace(",", "."));
      if (Number.isNaN(priceVal) || priceVal < 0 || priceVal > 1_000_000) {
        nextErrors.unitPrice = "Unit price must be between 0 and 1,000,000.";
      } else {
        parsedPrice = Math.round(priceVal * 100) / 100;
      }
    }

    const qty = Number(form.availableQuantity.replace(",", "."));
    if (!existing && (Number.isNaN(qty) || qty < 0)) {
      nextErrors.availableQuantity = "Available quantity cannot be negative.";
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    await onSubmit({
      sku,
      name,
      category,
      unit,
      unitPrice: parsedPrice,
      availableQuantity: qty || 0,
    });
    setSaving(false);
  };

  return (
    <Modal open={material !== null} onClose={onClose} closeLabel={ui.close} title={existing ? t.editTitle : t.addTitle}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label={t.name} error={errors.name}>
          {(id) => (
            <input
              id={id}
              required
              maxLength={120}
              value={form.name}
              aria-invalid={Boolean(errors.name)}
              onChange={(e) => update({ name: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
          <Field label={t.sku} error={errors.sku}>
            {(id) => (
              <input
                id={id}
                required
                maxLength={80}
                value={form.sku}
                aria-invalid={Boolean(errors.sku)}
                onChange={(e) => update({ sku: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.category} error={errors.category}>
            {(id) => (
              <>
                <input
                  id={id}
                  required
                  maxLength={80}
                  list="material-categories"
                  value={form.category}
                  aria-invalid={Boolean(errors.category)}
                  onChange={(e) => update({ category: e.target.value })}
                  className={inputClass}
                />
                <datalist id="material-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
        </div>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
          <Field label={t.unit} hint={t.unitHint} error={errors.unit}>
            {(id) => (
              <input
                id={id}
                required
                maxLength={20}
                value={form.unit}
                aria-invalid={Boolean(errors.unit)}
                onChange={(e) => update({ unit: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.unitPrice} error={errors.unitPrice}>
            {(id) => (
              <input
                id={id}
                inputMode="decimal"
                placeholder="0.00"
                value={form.unitPrice}
                aria-invalid={Boolean(errors.unitPrice)}
                onChange={(e) => update({ unitPrice: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        {!existing && (
          <Field label={t.openingStock} error={errors.availableQuantity}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                step="any"
                value={form.availableQuantity}
                aria-invalid={Boolean(errors.availableQuantity)}
                onChange={(e) => update({ availableQuantity: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        )}
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.secondary} flex-1`}>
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

function StockModal({
  material,
  onClose,
  onSubmit,
}: {
  material: MaterialRow | null;
  onClose: () => void;
  onSubmit: (delta: number, note: string) => Promise<void>;
}) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.materials.manage;
  const ui = dict.dashboard.ui;
  const [mode, setMode] = useState<"restock" | "correct">("restock");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  if (!material) return null;
  const current = Number(material.available_quantity);
  const value = Number(amount.replace(",", "."));
  // Restock adds the amount; a correction sets the counted stock.
  const delta = mode === "restock" ? value : value - current;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (amount.trim() === "" || Number.isNaN(value) || value < 0) {
      nextErrors.amount = "Please enter a valid non-negative quantity.";
    } else if (delta === 0) {
      nextErrors.amount = "Adjustment quantity cannot result in zero change.";
    }
    if (note.trim().length > 280) {
      nextErrors.note = "Note cannot exceed 280 characters.";
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    await onSubmit(Math.round(delta * 1000) / 1000, note.trim());
    setSaving(false);
  };

  const valid = amount.trim() !== "" && Number.isFinite(value) && value >= 0 && delta !== 0;

  return (
    <Modal open onClose={onClose} closeLabel={ui.close} title={interpolate(t.stockTitle, { name: material.name })}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm text-gray-600 text-center -mt-3">
          {t.currentStock}: <strong>{number.format(current)} {material.unit}</strong>
        </p>
        <div role="radiogroup" className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-gray-100">
          {(["restock", "correct"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => {
                setMode(m);
                setErrors({});
              }}
              className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${mode === m ? "bg-white shadow text-gray-900" : "text-gray-500"}`}
            >
              {m === "restock" ? t.restock : t.correct}
            </button>
          ))}
        </div>
        <Field label={mode === "restock" ? t.restockAmount : t.countedStock} hint={mode === "correct" ? t.correctHint : undefined} error={errors.amount}>
          {(id) => (
            <input
              id={id}
              required
              type="number"
              min={0}
              step="any"
              value={amount}
              aria-invalid={Boolean(errors.amount)}
              onChange={(e) => {
                setAmount(e.target.value);
                if (errors.amount) setErrors((prev) => ({ ...prev, amount: undefined! }));
              }}
              className={inputClass}
            />
          )}
        </Field>
        <Field label={t.note} error={errors.note}>
          {(id) => (
            <input
              id={id}
              maxLength={280}
              placeholder={t.notePlaceholder}
              value={note}
              aria-invalid={Boolean(errors.note)}
              onChange={(e) => {
                setNote(e.target.value);
                if (errors.note) setErrors((prev) => ({ ...prev, note: undefined! }));
              }}
              className={inputClass}
            />
          )}
        </Field>
        {valid && (
          <p className="text-xs text-gray-500 text-center">
            {interpolate(t.preview, { from: number.format(current), to: number.format(current + delta), unit: material.unit })}
          </p>
        )}
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.secondary} flex-1`}>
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
