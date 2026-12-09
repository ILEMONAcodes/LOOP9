import { notFound } from "next/navigation";
import { ApiError } from "@/lib/api/errors";
import { apiFetchOrLogin } from "@/lib/api/server";
import type { UserRow } from "@/lib/api/types";
import { EmployeeDetailView } from "./EmployeeDetailView";

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ lang: string; id: string }>;
}) {
  const { id } = await params;
  let user: UserRow;
  try {
    user = await apiFetchOrLogin<UserRow>(`/users/${id}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }

  return <EmployeeDetailView user={user} />;
}
