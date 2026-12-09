import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { apiFetchOrLogin } from "@/lib/api/server";
import type { Me } from "@/lib/api/types";

/**
 * Data-access-layer entry point: resolves the signed-in admin (owner/manager) or redirects.
 * Deduped per request.
 */
export const getCurrentUser = cache(async (): Promise<Me> => {
  const me = await apiFetchOrLogin<Me>("/auth/me");
  if (me.role !== "owner" && me.role !== "manager") redirect("/auth/login?denied=1");
  return me;
});

export function isOwner(me: Me) {
  return me.role === "owner";
}
