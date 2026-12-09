import { getCurrentUser } from "@/lib/auth";
import { ActivityView } from "./ActivityView";

export default async function ActivityPage() {
  // The dashboard layout already resolves owner/manager; activity/errors are
  // owner+manager content, so no extra role gate beyond authentication.
  await getCurrentUser();
  return <ActivityView />;
}
