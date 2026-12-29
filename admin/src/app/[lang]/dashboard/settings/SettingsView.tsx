"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { PasswordInput } from "@/components/PasswordInput";
import { errorMessage } from "@/lib/api/errors";
import type { CompanySettings } from "@/lib/api/types";
import { changePasswordAction } from "@/lib/actions/auth";
import { updateProfileAction } from "@/lib/actions/settings";
import { normalizePhone, validateE164Phone } from "@/lib/validation";
import { LogoutDialog } from "../components/LogoutDialog";
import { useMe } from "../components/Providers";
import { Card, Field, PageHeader, buttonClass, inputClass, useToast } from "../components/ui";
import { CompanyTab } from "./CompanyTab";
import { ExportsTab } from "./ExportsTab";
import { AuditTab } from "./AuditTab";
import { TimesheetsTab } from "./TimesheetsTab";
import { ConflictsTab } from "./ConflictsTab";
import { VehiclesTab } from "./VehiclesTab";
import { ClientsTab } from "./ClientsTab";

type Tab = "account" | "company" | "clients" | "vehicles" | "timesheets" | "conflicts" | "exports" | "audit";
const TAB_KEYS: Tab[] = ["account", "company", "clients", "vehicles", "timesheets", "conflicts", "exports", "audit"];
const MIN_PASSWORD = 12;

export function SettingsView({
  company,
  users,
  embedded = false,
}: {
  company: CompanySettings;
  users: { id: string; name: string; active: boolean }[];
  /** Modal mode: no page header, no URL-persisted tab. */
  embedded?: boolean;
}) {
  const { dict } = useI18n();
  const me = useMe();
  const t = dict.dashboard.settings;
  const searchParams = useSearchParams();
  const [tab, setTabState] = useState<Tab>(() => {
    if (embedded) return "account";
    const requested = searchParams.get("tab") as Tab | null;
    return requested && TAB_KEYS.includes(requested) && (requested !== "audit" || me.role === "owner") ? requested : "account";
  });
  const { toast, showSuccess, showError } = useToast();

  const tabs: { key: Tab; label: string }[] = [
    { key: "account", label: t.tabs.account },
    { key: "company", label: t.tabs.company },
    { key: "clients", label: t.tabs.clients },
    { key: "vehicles", label: t.tabs.vehicles },
    { key: "timesheets", label: t.tabs.timesheets },
    { key: "conflicts", label: t.tabs.conflicts },
    { key: "exports", label: t.tabs.exports },
    ...(me.role === "owner" ? [{ key: "audit" as const, label: t.tabs.audit }] : []),
  ];

  // The open tab lives in the URL (?tab=) so reloads, links and the back button keep it — page mode only.
  const setTab = (next: Tab) => {
    setTabState(next);
    if (embedded) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };
  // Tab strip is horizontal on phones, vertical from lg — report that to AT,
  // and keep the active tab scrolled into view inside the strip.
  const [isDesktopTabs, setIsDesktopTabs] = useState(false);
  const tabStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktopTabs(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const strip = tabStripRef.current;
    const active = document.getElementById(`settings-tab-${tab}`);
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
  }, [tab]);

  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const target = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : step ? (index + step + tabs.length) % tabs.length : -1;
    if (target < 0) return;
    e.preventDefault();
    setTab(tabs[target].key);
    document.getElementById(`settings-tab-${tabs[target].key}`)?.focus();
  };

  return (
    <div className={`space-y-6 ${embedded ? "" : "max-w-6xl animate-fade-in"}`}>
      {!embedded && <PageHeader tone="cream" title={t.title} subtitle={t.subtitle} />}

      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-5 lg:gap-7 items-start">
        <div className="relative min-w-0 lg:sticky lg:top-6">
        <div ref={tabStripRef} aria-label={t.title} role="tablist" aria-orientation={isDesktopTabs ? "vertical" : "horizontal"} className="flex lg:flex-col gap-1.5 p-2 rounded-[28px] bg-loop-navy-raised/70 border border-white/10 shadow-[0_14px_36px_rgba(8,26,42,0.3)] overflow-x-auto no-scrollbar">
          {tabs.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`settings-tab-${item.key}`}
              aria-selected={tab === item.key}
              aria-controls="settings-panel"
              tabIndex={tab === item.key ? 0 : -1}
              onKeyDown={(e) => onTabKeyDown(e, index)}
              onClick={() => setTab(item.key)}
              className={`admin-focus shrink-0 whitespace-nowrap text-left min-h-11 px-5 py-3 rounded-full text-sm font-extrabold transition cursor-pointer ${
                tab === item.key ? "bg-loop-orange text-loop-navy shadow-[0_10px_24px_rgba(232,93,38,0.35)]" : "text-loop-cream/75 hover:text-loop-cream hover:bg-white/10"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        {/* Edge fade: hints the strip scrolls sideways on phones. */}
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-10 rounded-r-[28px] bg-gradient-to-l from-loop-navy-deep to-transparent lg:hidden" />
        </div>

        <div role="tabpanel" id="settings-panel" aria-labelledby={`settings-tab-${tab}`} className="min-w-0">
          {tab === "account" && <AccountTab onSuccess={showSuccess} onError={showError} />}
          {tab === "company" && <CompanyTab company={company} onSuccess={showSuccess} onError={showError} />}
          {tab === "clients" && <ClientsTab onSuccess={showSuccess} onError={showError} />}
          {tab === "vehicles" && (
            <VehiclesTab users={users.filter((u) => u.active)} onSuccess={showSuccess} onError={showError} />
          )}
          {tab === "timesheets" && <TimesheetsTab onSuccess={showSuccess} onError={showError} />}
          {tab === "conflicts" && (
            <ConflictsTab users={Object.fromEntries(users.map((u) => [u.id, u.name]))} onSuccess={showSuccess} onError={showError} />
          )}
          {tab === "exports" && <ExportsTab onError={showError} />}
          {tab === "audit" && me.role === "owner" && <AuditTab onError={showError} />}
        </div>
      </div>
      {toast}
    </div>
  );
}

function AccountTab({ onSuccess, onError }: { onSuccess: (msg: string) => void; onError: (msg: string) => void }) {
  const { dict } = useI18n();
  const router = useRouter();
  const me = useMe();
  const t = dict.dashboard.settings;

  const [profile, setProfile] = useState({
    firstName: me.firstName,
    lastName: me.lastName,
    phone: me.phone ?? "",
    address: me.address ?? "",
  });
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwords, setPasswords] = useState({ old: "", next: "", repeat: "" });
  const [passwordError, setPasswordError] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [isLogoutOpen, setIsLogoutOpen] = useState(false);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!profile.firstName.trim()) errs.firstName = dict.errors.VALIDATION || "First name is required.";
    if (!profile.lastName.trim()) errs.lastName = dict.errors.VALIDATION || "Last name is required.";

    const normalizedPhone = profile.phone.trim() ? normalizePhone(profile.phone) : null;
    if (normalizedPhone && !validateE164Phone(normalizedPhone)) {
      errs.phone = "Phone must be in international format (e.g. +491701234567).";
    }
    setProfileErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSavingProfile(true);
    const res = await updateProfileAction({
      firstName: profile.firstName.trim(),
      lastName: profile.lastName.trim(),
      phone: normalizedPhone,
      address: profile.address.trim() || null,
    });
    setSavingProfile(false);
    if (!res.ok) {
      onError(errorMessage(dict.errors, res.code));
      return;
    }
    onSuccess(t.profile.saved);
    router.refresh();
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwords.next.length < MIN_PASSWORD) return setPasswordError(t.changePassword.tooShort);
    if (passwords.next !== passwords.repeat) return setPasswordError(t.changePassword.mismatch);
    setPasswordError("");
    setSavingPassword(true);
    const res = await changePasswordAction(passwords.old, passwords.next);
    setSavingPassword(false);
    if (!res.ok) {
      setPasswordError(errorMessage(dict.errors, res.code));
      return;
    }
    setPasswords({ old: "", next: "", repeat: "" });
    onSuccess(t.changePassword.success);
  };

  const passwordFields = [
    { key: "old", label: t.changePassword.old, autoComplete: "current-password" },
    { key: "next", label: t.changePassword.new, autoComplete: "new-password" },
    { key: "repeat", label: t.changePassword.repeat, autoComplete: "new-password" },
  ] as const;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <Card title={t.profile.title} description={`${me.email ?? ""} · ${dict.dashboard.employees.roles[me.role]}`}>
        <form onSubmit={saveProfile} noValidate className="space-y-4">
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <Field label={t.profile.firstName} error={profileErrors.firstName}>
              {(id) => (
                <input
                  id={id}
                  required
                  value={profile.firstName}
                  aria-invalid={Boolean(profileErrors.firstName)}
                  onChange={(e) => {
                    setProfile({ ...profile, firstName: e.target.value });
                    if (profileErrors.firstName) setProfileErrors((prev) => ({ ...prev, firstName: undefined! }));
                  }}
                  className={inputClass}
                />
              )}
            </Field>
            <Field label={t.profile.lastName} error={profileErrors.lastName}>
              {(id) => (
                <input
                  id={id}
                  required
                  value={profile.lastName}
                  aria-invalid={Boolean(profileErrors.lastName)}
                  onChange={(e) => {
                    setProfile({ ...profile, lastName: e.target.value });
                    if (profileErrors.lastName) setProfileErrors((prev) => ({ ...prev, lastName: undefined! }));
                  }}
                  className={inputClass}
                />
              )}
            </Field>
          </div>
          <Field label={t.profile.phone} hint={t.profile.phoneHint} error={profileErrors.phone}>
            {(id) => (
              <input
                id={id}
                type="tel"
                placeholder="+4915112345678"
                value={profile.phone}
                aria-invalid={Boolean(profileErrors.phone)}
                onChange={(e) => {
                  setProfile({ ...profile, phone: e.target.value });
                  if (profileErrors.phone) setProfileErrors((prev) => ({ ...prev, phone: undefined! }));
                }}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.profile.address}>
            {(id) => (
              <input
                id={id}
                value={profile.address}
                onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <button type="submit" disabled={savingProfile} className={`${buttonClass.primary} w-full py-3 flex items-center justify-center gap-2`}>
            {savingProfile && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{dict.dashboard.ui.save}</span>
          </button>
        </form>
      </Card>

      <div className="space-y-6">
        <Card title={t.changePassword.title} description={t.changePassword.description}>
          <form onSubmit={handlePasswordSubmit} noValidate className="space-y-4">
            {passwordFields.map((f) => (
              <Field key={f.key} label={f.label}>
                {(id) => (
                  <PasswordInput
                    id={id}
                    required
                    autoComplete={f.autoComplete}
                    value={passwords[f.key]}
                    aria-invalid={Boolean(passwordError)}
                    onChange={(e) => {
                      setPasswords((p) => ({ ...p, [f.key]: e.target.value }));
                      if (passwordError) setPasswordError("");
                    }}
                    className={inputClass}
                  />
                )}
              </Field>
            ))}
            {passwordError && (
              <p role="alert" className="text-xs font-semibold text-loop-coral flex items-center gap-1.5">
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>{passwordError}</span>
              </p>
            )}
            <button type="submit" disabled={savingPassword} className={`${buttonClass.primary} w-full py-3 flex items-center justify-center gap-2`}>
              {savingPassword && (
                <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              )}
              <span>{t.changePassword.submit}</span>
            </button>
          </form>
        </Card>

        <Card>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="loop-display text-xl text-loop-navy">{t.logout.title}</p>
              <p className="text-sm font-semibold text-loop-ink-soft mt-1.5">{t.logout.description}</p>
            </div>
            <button type="button" onClick={() => setIsLogoutOpen(true)} className={`${buttonClass.danger} py-2.5 px-5`}>
              {t.logout.button}
            </button>
          </div>
        </Card>
      </div>

      <LogoutDialog open={isLogoutOpen} onClose={() => setIsLogoutOpen(false)} />
    </div>
  );
}
