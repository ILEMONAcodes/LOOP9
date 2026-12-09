"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { logoutAction } from "@/lib/actions/auth";
import { ConfirmDialog } from "./ui";

export function LogoutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.settings.logout;

  return (
    <ConfirmDialog
      open={open}
      title={t.confirm}
      confirmLabel={t.button}
      cancelLabel={dict.dashboard.ui.cancel}
      onCancel={onClose}
      onConfirm={async () => {
        onClose();
        await logoutAction();
        router.replace(`/${locale}/auth/login`);
        router.refresh();
      }}
    />
  );
}
