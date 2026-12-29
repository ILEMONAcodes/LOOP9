"use client";

import React, { useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { CompanySettings } from "@/lib/api/types";
import { getSettingsDataAction } from "@/lib/actions/settings";
import { Modal, buttonClass } from "./ui";
import { SettingsView } from "../settings/SettingsView";

type SettingsData = { company: CompanySettings; users: { id: string; name: string; active: boolean }[] };

/** The full settings screen (all tabs, incl. sign-out) inside a large, cancelable modal. */
export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { dict } = useI18n();
  const [data, setData] = useState<SettingsData | null>(null);
  const [failed, setFailed] = useState(false);

  // Loaded on first open; kept afterwards so re-opening doesn't refetch.
  useEffect(() => {
    if (!open || data || failed) return;
    let alive = true;
    getSettingsDataAction().then((res) => {
      if (!alive) return;
      if (res.ok) setData(res.data);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [open, data, failed]);

  const retry = () => {
    setFailed(false);
    setData(null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeLabel={dict.dashboard.ui.close}
      title={dict.dashboard.settings.title}
      maxWidth="max-w-4xl"
      variant="bare"
    >
      <div className="bg-loop-navy-deep rounded-t-[28px] sm:rounded-[32px] text-loop-cream sm:h-[85dvh] overflow-y-auto no-scrollbar sm:p-8 p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="relative overflow-hidden rounded-[28px] bg-loop-cream px-6 py-6 sm:px-8 mb-6 pr-20">
          <span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 h-44 w-44 rounded-full border-[18px] border-loop-sky/50" />
          <h2 className="relative loop-display text-4xl sm:text-5xl text-loop-navy">{dict.dashboard.settings.title}</h2>
          <p className="relative text-[15px] font-bold text-loop-navy/75 mt-2">{dict.dashboard.settings.subtitle}</p>
        </div>
        {data ? (
          <SettingsView embedded company={data.company} users={data.users} />
        ) : (
          <div className="h-[50dvh] flex flex-col items-center justify-center gap-3">
            {failed ? (
              <>
                <p className="rounded-3xl bg-loop-coral/15 px-5 py-4 text-sm font-bold text-loop-cream">{dict.errors.UNKNOWN}</p>
                <button type="button" onClick={retry} className={buttonClass.secondary}>
                  {dict.common.loading}
                </button>
              </>
            ) : (
              <>
                <span className="w-10 h-10 rounded-full border-4 border-white/15 border-t-loop-orange animate-spin" aria-hidden />
                <p className="text-sm font-bold text-loop-cream/70">{dict.common.loading}</p>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
