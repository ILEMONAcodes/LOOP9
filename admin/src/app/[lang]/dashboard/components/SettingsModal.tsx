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
      <div className="bg-white rounded-t-[24px] sm:rounded-[24px] text-gray-900 sm:h-[85dvh] overflow-y-auto no-scrollbar sm:p-8 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {data ? (
          <SettingsView embedded company={data.company} users={data.users} />
        ) : (
          <div className="h-[50dvh] flex flex-col items-center justify-center gap-3">
            {failed ? (
              <>
                <p className="text-sm text-gray-500">{dict.errors.UNKNOWN}</p>
                <button type="button" onClick={retry} className={buttonClass.secondary}>
                  {dict.common.loading}
                </button>
              </>
            ) : (
              <>
                <span className="w-8 h-8 rounded-full border-2 border-gray-200 border-t-[#3c6ee6] animate-spin" aria-hidden />
                <p className="text-sm text-gray-500">{dict.common.loading}</p>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
