/** Client-side project requests (absence · vacation · materials · other) until a
 *  backend table exists — same localStorage pattern as timetracking_employee_projects. */
export type ProjectRequestType = "absence" | "vacation" | "materials" | "other";

export interface ProjectRequest {
  id: string;
  projectId: string;
  /** Day the request is for (YYYY-MM-DD). */
  ymd: string;
  type: ProjectRequestType;
  note: string;
  createdAt: string;
}

export const PROJECT_REQUESTS_KEY = "timetracking_project_requests";

export function getProjectRequests(): ProjectRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PROJECT_REQUESTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addProjectRequest(input: Pick<ProjectRequest, "projectId" | "ymd" | "type" | "note">): ProjectRequest {
  const request: ProjectRequest = {
    ...input,
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}`,
    createdAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(PROJECT_REQUESTS_KEY, JSON.stringify([...getProjectRequests(), request]));
  } catch {}
  return request;
}
