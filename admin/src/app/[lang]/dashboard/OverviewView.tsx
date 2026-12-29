"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import type { ClientRow, JobTitleRow, LeaveCalendarItem, MaterialConsumption, PresenceRow, ProjectAssignmentRow, ProjectRow, TaskRow, UserRow } from "@/lib/api/types";
import { errorMessage } from "@/lib/api/errors";
import { dateKey } from "@/lib/time";
import { createJobTitleAction, deleteJobTitleAction, updateJobTitleAction } from "@/lib/actions/job-titles";
import { createProjectAction, createProjectAssignmentAction, listProjectAssignmentsAction, updateProjectAssignmentAction } from "@/lib/actions/projects";
import { findProjectRoomAction } from "@/lib/actions/chat";
import { getProjectMaterialConsumptionAction } from "@/lib/actions/materials";
import { ProjectForm, emptyProjectValues, type ProjectMemberRef } from "./components/ProjectForm";
import { activeEmployees as activeEmployeeRows, inactiveEmployees as inactiveEmployeeRows } from "@/lib/people";
import { EditProjectModal } from "./components/EditProjectModal";
import { ProjectOverviewModal } from "./components/ProjectOverviewModal";
import { ProjectMaterialsModal } from "./components/ProjectMaterialsModal";
import { ProjectCalendarModal } from "./components/ProjectCalendarModal";
import { ProjectEmployeesModal } from "./components/ProjectEmployeesModal";
import { TaskInspector } from "./components/TaskInspector";
import { EmployeeStateModal, type ModalMember } from "./components/EmployeeStateModal";
import { JobTitlesModal } from "./components/JobTitlesModal";
import { useBadges, useLiveRefresh, useOverviewHeader } from "./components/Providers";
import { Modal, StatTile, inputClass, buttonClass, useToast } from "./components/ui";

/** Which stat tile opened the member modal; drives the member list and its deep link. */
type MemberBucket = "all" | "active" | "inactive" | "vacation" | "absent";

/** Burnt-orange pill behind the three header CTAs. */
const ctaClass =
  "admin-focus inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 min-h-14 sm:min-h-11 px-2 sm:px-5 py-2 sm:py-2.5 rounded-[24px] sm:rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy text-[11px] sm:text-sm leading-tight text-center font-extrabold shadow-[0_10px_24px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

export function OverviewView({
  projects,
  employees,
  presence,
  tasks,
  leaveToday,
  clients,
  initialJobTitles = [],
  initialAssignments = [],
}: {
  projects: ProjectRow[];
  employees: UserRow[];
  presence: PresenceRow[];
  tasks: TaskRow[];
  /** Leave allocations for today, pending or approved (GET /leave/calendar). */
  leaveToday: LeaveCalendarItem[];
  /** Client options for the new-project modal (GET /clients). */
  clients: ClientRow[];
  /** Server-fetched job titles (GET /admin/job-titles) seeding the client list. */
  initialJobTitles?: JobTitleRow[];
  /** Initial project assignments for active projects. */
  initialAssignments?: ProjectAssignmentRow[];
}) {
  const { dict, locale } = useI18n();
  const router = useRouter();
  const { unreadMessages } = useBadges();
  const { toast, showSuccess, showError } = useToast();
  /** Locally created projects ride along until the next server refresh dedups them. */
  const [localProjects, setLocalProjects] = useState<ProjectRow[]>([]);
  const projectList = useMemo(() => {
    const byId = new Map<string, ProjectRow>();
    for (const p of localProjects) byId.set(p.id, p);
    for (const p of projects) byId.set(p.id, p);
    return [...byId.values()];
  }, [projects, localProjects]);
  useLiveRefresh({ presence: true });
  // Search and the modal flags live in the shared header context: the desktop
  // top-bar CTAs/search and the mobile in-page bar write the same values.
  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    jobTitlesOpen,
    setJobTitlesOpen,
    newProjectOpen,
    setNewProjectOpen,
    openChat,
  } = useOverviewHeader();
  const [jobsProject, setJobsProject] = useState<ProjectRow | null>(null);
  const [jobsRows, setJobsRows] = useState<MaterialConsumption[] | null>(null);
  /** Popup for project-card chat clicks where no group room exists yet. */
  const [noChatProject, setNoChatProject] = useState<ProjectRow | null>(null);
  /** To-Dos button: the clicked project, whose tasks open as a modal (TaskInspector). */
  const [tasksProject, setTasksProject] = useState<ProjectRow | null>(null);
  /** Calendar button: progressive project timeline & creation date modal. */
  const [calendarProject, setCalendarProject] = useState<ProjectRow | null>(null);
  /** Project card click: the screenshot-223 photo grid of the project's employees. */
  const [teamModalProject, setTeamModalProject] = useState<ProjectRow | null>(null);
  /** Project card currently under a dragged employee (drop-target highlight). */
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  /** Employee id while a photo drag is in flight: the employees modal renders
   *  ghosted so it never blocks the drop targets. Cleared from window-level
   *  drag listeners (drop/dragend fire wherever the drag ends — even after the
   *  source modal unmounts), so the flag can't get stuck invisible. */
  const [draggingEmployee, setDraggingEmployee] = useState<string | null>(null);
  /** Screenshot-219 badge click: project + which state bucket, modal lists the people. */
  const [cardBucketModal, setCardBucketModal] = useState<{ projectId: string; bucket: Exclude<MemberBucket, "all"> } | null>(null);
  const [jobTitles, setJobTitles] = useState<JobTitleRow[]>(initialJobTitles);
  const [memberModal, setMemberModal] = useState<MemberBucket | null>(null);
  const [editProjectId, setEditProjectId] = useState<string | null>(null);
  const [overviewProjectId, setOverviewProjectId] = useState<string | null>(null);
  /** §6E: current/former members of the open project from GET /projects/:id/assignments. */
  const [assignmentRefs, setAssignmentRefs] = useState<{
    projectId: string;
    current: ProjectMemberRef[];
    former: ProjectMemberRef[];
  } | null>(null);
  /** Active assignments keyed by userId: { assignmentId, projectId } */
  const [activeAssignments, setActiveAssignments] = useState<Record<string, { assignmentId: string; projectId: string }>>(() => {
    const map: Record<string, { assignmentId: string; projectId: string }> = {};
    for (const a of initialAssignments) {
      if (a.is_current && a.status === "active") {
        map[a.user_id] = { assignmentId: a.id, projectId: a.project_id };
      }
    }
    return map;
  });

  const employeeProjects = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [userId, assign] of Object.entries(activeAssignments)) {
      map[userId] = assign.projectId;
    }
    return map;
  }, [activeAssignments]);

  // Load assignments when the overview modal opens (employees live there only);
  // on failure the task-assignee fallback below keeps legacy behavior.
  const closeEdit = useCallback(() => {
    setEditProjectId(null);
  }, []);
  const closeOverview = useCallback(() => {
    setOverviewProjectId(null);
    setAssignmentRefs(null);
  }, []);
  useEffect(() => {
    const projectId = overviewProjectId;
    if (!projectId) return;
    let cancelled = false;
    listProjectAssignmentsAction(projectId).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        const refFor = new Map<string, ProjectMemberRef>();
        const current: ProjectMemberRef[] = [];
        const former: ProjectMemberRef[] = [];
        for (const r of res.data) {
          if (!refFor.has(r.user_id)) {
            refFor.set(r.user_id, {
              id: r.user_id,
              userId: r.user_id,
              name: `${r.first_name} ${r.last_name}`,
              avatarUrl: r.avatarUrl ?? undefined,
            });
          }
          (r.is_current ? current : former).push(refFor.get(r.user_id)!);
        }
        setAssignmentRefs({ projectId, current, former });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [overviewProjectId]);

  const tBadges = dict.dashboard.filterBadges;
  const tCard = dict.dashboard.projectCard;
  const tMembers = dict.dashboard.members;
  const tAccountStatus = dict.dashboard.employees.accountStatuses;
  const employeeNames = useMemo(
    () => Object.fromEntries(employees.map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees],
  );

  // The calendar has one row per person AND per day part; work with people, not rows.
  const leaveByUser = useMemo(() => {
    const map = new Map<string, LeaveCalendarItem>();
    for (const item of leaveToday) if (!map.has(item.userId)) map.set(item.userId, item);
    return map;
  }, [leaveToday]);

  const vacationPeople = useMemo(
    () => [...leaveByUser.values()].filter((l) => l.type === "vacation" || l.type === "overtime_compensation"),
    [leaveByUser],
  );

  /** People away today: sick rows from the calendar, falling back to the live radar when the day has no rows. */
  const absentPeople = useMemo(() => {
    const rows = [...leaveByUser.values()].filter((l) => l.type === "sick" || l.type === "absence");
    if (rows.length > 0) return rows;
    const onRoster = new Set(employees.filter((e) => e.status === "active").map((e) => e.id));
    return presence
      .filter((p) => onRoster.has(p.user_id) && p.radar_category === "on_leave")
      .map(
        (p): LeaveCalendarItem => ({
          id: `radar-${p.user_id}`,
          userId: p.user_id,
          userFullName: `${p.first_name} ${p.last_name}`,
          day: "",
          part: "",
          type: "absence",
          status: "approved",
        }),
      );
  }, [leaveByUser, presence, employees]);

  /** People with vacation/absence rows today — classification base for the tiles and the per-project card badges. */
  const onVacationIds = useMemo(
    () => new Set(vacationPeople.map((l) => l.userId)),
    [vacationPeople],
  );
  const absentIds = useMemo(
    () => new Set(absentPeople.map((l) => l.userId)),
    [absentPeople],
  );

  // §2: live-presence classification (lib/people.ts, tested): Active = an open
  // shift right now (working/driving/verified/break); Inactive = active-account
  // technicians who are not on the clock. Deactivated/pending accounts surface
  // only in the Employees modal, so the two tiles no longer depend on account
  // status never changing in practice.
  //
  // People on vacation/absence are excluded from both tiles for surface parity:
  // the per-project card badges carve them out into Vacation/Absent the same
  // way, so a person can never count as Inactive here but Absent there.
  const leaveAwayIds = useMemo(() => new Set([...onVacationIds, ...absentIds]), [onVacationIds, absentIds]);
  const activeEmployees = useMemo(
    () => activeEmployeeRows(employees, presence, { excludedIds: leaveAwayIds }),
    [employees, presence, leaveAwayIds],
  );
  const inactiveEmployees = useMemo(
    () => inactiveEmployeeRows(employees, presence, { excludedIds: leaveAwayIds }),
    [employees, presence, leaveAwayIds],
  );
  /** ID lookups for the per-project card badges. */
  const activeIds = useMemo(() => new Set(activeEmployees.map((a) => a.id)), [activeEmployees]);
  const inactiveIds = useMemo(() => new Set(inactiveEmployees.map((a) => a.id)), [inactiveEmployees]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const tasksByProject = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const task of tasks) map.set(task.project_id, [...(map.get(task.project_id) ?? []), task]);
    return map;
  }, [tasks]);

  /** Per-project roster (task assignees + frontend assigned employees) with the people classification applied: the four
   *  colored count badges on the screenshot-219 card, each one opening its member list. */
  const projectMembers = useCallback(
    (projectId: string): ProjectMemberRef[] => {
      const seen = new Map<string, ProjectMemberRef>();
      for (const task of tasksByProject.get(projectId) ?? []) {
        if (task.assignee_id && !seen.has(task.assignee_id)) {
          const u = employeeById.get(task.assignee_id);
          seen.set(task.assignee_id, {
            id: task.assignee_id,
            userId: task.assignee_id,
            name: u ? `${u.first_name} ${u.last_name}` : "—",
            avatarUrl: u?.avatarUrl ?? undefined,
          });
        }
      }
      for (const [memberKey, pId] of Object.entries(employeeProjects)) {
        if (pId === projectId) {
          const u = employeeById.get(memberKey);
          if (u && !seen.has(u.id)) {
            seen.set(u.id, {
              id: u.id,
              userId: u.id,
              name: `${u.first_name} ${u.last_name}`,
              avatarUrl: u?.avatarUrl ?? undefined,
            });
          }
        }
      }
      return [...seen.values()];
    },
    [tasksByProject, employeeById, employeeProjects],
  );

  /** Live-state border color for a person's avatar: vacation orange · absent purple ·
   *  active green · inactive red — the same tones as the per-project card badges. */
  const stateColorFor = useCallback(
    (id: string): string =>
      onVacationIds.has(id)
        ? "#d68936"
        : absentIds.has(id)
          ? "#c026d3"
          : activeIds.has(id)
            ? "#0e7c4a"
            : inactiveIds.has(id)
              ? "#c93b3b"
              : "#6b7280",
    [onVacationIds, absentIds, activeIds, inactiveIds],
  );

  /** Project roster + live-state color, behind the card avatar strip and the screenshot-223 grid. */
  const rosterWithState = useCallback(
    (projectId: string) => projectMembers(projectId).map((m) => ({ ...m, stateColor: stateColorFor(m.id) })),
    [projectMembers, stateColorFor],
  );

  /** Drag & drop: employees are draggable between project cards. Dropping creates/updates
   *  the employee→project assignment via backend APIs and closes the modal. */
  const handleDropEmployee = useCallback(
    async (target: ProjectRow, employeeId: string) => {
      setTeamModalProject(null);
      const name = employeeNames[employeeId] ?? employeeId;
      const current = activeAssignments[employeeId];
      if (current?.projectId === target.id) return;

      const today = dateKey(new Date(), "Europe/Berlin");

      // If already assigned to another project, end previous assignment
      if (current) {
        const endRes = await updateProjectAssignmentAction(current.projectId, current.assignmentId, {
          status: "ended",
          to: today,
        });
        if (!endRes.ok) {
          showError(errorMessage(dict.errors, endRes.code));
          return;
        }
      }

      const res = await createProjectAssignmentAction(target.id, {
        userId: employeeId,
        from: today,
      });

      if (!res.ok) {
        showError(errorMessage(dict.errors, res.code));
        return;
      }

      setActiveAssignments((prev) => ({
        ...prev,
        [employeeId]: { assignmentId: res.data.id, projectId: target.id },
      }));
      showSuccess(`${name} ${dict.dashboard.teamGrid.moved.replace("{project}", target.name)}`);
    },
    [activeAssignments, employeeNames, dict, showSuccess, showError],
  );

  /** Move-menu variant of the drop: the profile picker passes a project id. */
  const handleMoveEmployee = useCallback(
    (employeeId: string, projectId: string) => {
      const target = projectList.find((p) => p.id === projectId);
      if (target) void handleDropEmployee(target, employeeId);
    },
    [projectList, handleDropEmployee],
  );

  /** Remove-menu: ends the employee's active assignment on this project via backend API. */
  const handleRemoveEmployeeProject = useCallback(
    async (employeeId: string, projectId: string) => {
      const current = activeAssignments[employeeId];
      if (!current || current.projectId !== projectId) return;

      const today = dateKey(new Date(), "Europe/Berlin");
      const name = employeeNames[employeeId] ?? employeeId;
      const project = projectList.find((p) => p.id === projectId);

      const res = await updateProjectAssignmentAction(projectId, current.assignmentId, {
        status: "ended",
        to: today,
      });

      if (!res.ok) {
        showError(errorMessage(dict.errors, res.code));
        return;
      }

      setActiveAssignments((prev) => {
        const next = { ...prev };
        delete next[employeeId];
        return next;
      });

      showSuccess(`${name} ${dict.dashboard.teamGrid.removed.replace("{project}", project?.name ?? "")}`);
    },
    [activeAssignments, employeeNames, projectList, dict, showSuccess, showError],
  );

  const handleAssignEmployeeProject = useCallback(
    (memberId: string, projectId: string) => {
      if (!projectId) {
        const current = activeAssignments[memberId];
        if (current) {
          void handleRemoveEmployeeProject(memberId, current.projectId);
        }
      } else {
        const target = projectList.find((p) => p.id === projectId);
        if (target) {
          void handleDropEmployee(target, memberId);
        }
      }
    },
    [activeAssignments, handleRemoveEmployeeProject, projectList, handleDropEmployee],
  );

  const onEmployeeDragStart = useCallback((e: React.DragEvent, employeeId: string) => {
    e.dataTransfer.setData("application/x-counted-employee", employeeId);
    e.dataTransfer.effectAllowed = "move";
    setDraggingEmployee(employeeId);
  }, []);

  /** Window-level cleanup for the drag flag: fires on drop (any target), cancel
   *  and Esc, even when the source modal was already unmounted. */
  useEffect(() => {
    if (!draggingEmployee) return;
    const endDrag = () => setDraggingEmployee(null);
    window.addEventListener("dragend", endDrag, true);
    window.addEventListener("drop", endDrag, true);
    return () => {
      window.removeEventListener("dragend", endDrag, true);
      window.removeEventListener("drop", endDrag, true);
    };
  }, [draggingEmployee]);

  const handleAddJobTitle = async (name: string): Promise<boolean> => {
    const res = await createJobTitleAction(name);
    if (!res.ok) {
      showError(res.message || dict.dashboard.jobTitles.dupe);
      return false;
    }
    setJobTitles((prev) => [...prev, res.data].sort((a, b) => a.name.localeCompare(b.name)));
    return true;
  };

  const handleRenameJobTitle = async (id: string, name: string): Promise<boolean> => {
    const res = await updateJobTitleAction(id, name);
    if (!res.ok) {
      showError(res.message || dict.dashboard.jobTitles.dupe);
      return false;
    }
    setJobTitles((prev) =>
      prev
        .map((x) => (x.id === id ? res.data : x))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
    return true;
  };

  const handleDeleteJobTitle = async (id: string): Promise<boolean> => {
    const previous = jobTitles;
    setJobTitles((prev) => prev.filter((x) => x.id !== id));
    const res = await deleteJobTitleAction(id);
    if (!res.ok) {
      setJobTitles(previous);
      const isAssigned = res.code === "JOB_TITLE_IN_USE";
      showError(
        isAssigned
          ? (dict.dashboard.jobTitles.inUse ?? res.message ?? "In use")
          : (res.message ?? "Failed to delete"),
      );
      return false;
    }
    return true;
  };

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projectList.filter(
      (p) =>
        !q ||
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.address ?? "").toLowerCase().includes(q),
    );
  }, [projectList, searchQuery]);


  /** Rows + deep link behind the currently opened member modal. */
  const memberModalData = useMemo(() => {
    if (!memberModal) return null;
    const userMembers = (users: UserRow[]): ModalMember[] =>
      users.map((u) => ({
        id: u.id,
        userId: u.id,
        name: `${u.first_name} ${u.last_name}`,
        avatarUrl: u.avatarUrl ?? undefined,
        address: u.address ?? null,
        tone:
          u.status === "active"
            ? undefined
            : u.status === "deactivated"
              ? "red"
              : u.status === "invited"
                ? "blue"
                : "orange",
        statusLabel: u.status === "active" ? undefined : tAccountStatus[u.status],
      }));
    /** Pill for the four live-state modals: the same tone + label mapping as the
     *  per-project card badges (cardBucketPeople). A plain account status is
     *  meaningless here — inside the Inactive list every technician's account is
     *  technically "active", which made all cards show a wrong green pill. */
    const bucketPill = (
      bucket: Exclude<MemberBucket, "all">,
    ): { tone: NonNullable<ModalMember["tone"]>; statusLabel: string } =>
      bucket === "active"
        ? { tone: "green", statusLabel: tBadges.active }
        : bucket === "inactive"
          ? { tone: "red", statusLabel: tBadges.inactive }
          : bucket === "vacation"
            ? { tone: "orange", statusLabel: tBadges.vacation }
            : { tone: "purple", statusLabel: tBadges.absent };

    /** Tile rosters resolve to real employees: pick up avatar + address from the roster. */
    const stateMembers = (users: UserRow[], bucket: "active" | "inactive"): ModalMember[] => {
      const pill = bucketPill(bucket);
      return users.map((u) => ({
        id: u.id,
        userId: u.id,
        name: `${u.first_name} ${u.last_name}`,
        avatarUrl: u.avatarUrl ?? undefined,
        address: u.address ?? null,
        tone: pill.tone,
        statusLabel: pill.statusLabel,
      }));
    };
    const leaveBucketMembers = (items: LeaveCalendarItem[], bucket: "vacation" | "absent"): ModalMember[] => {
      const pill = bucketPill(bucket);
      return items.map((l) => {
        const u = employeeById.get(l.userId);
        return {
          id: `${l.userId}-${l.id}`,
          userId: l.userId,
          name: l.userFullName ?? "—",
          avatarUrl: u?.avatarUrl ?? undefined,
          address: u?.address ?? null,
          tone: pill.tone,
          statusLabel: pill.statusLabel,
        };
      });
    };
    switch (memberModal) {
      case "all":
        return {
          title: tMembers.titleAll,
          members: userMembers(employees),
        };
      case "active":
        return {
          title: tMembers.titleActive,
          members: stateMembers(activeEmployees, "active"),
        };
      case "inactive":
        return {
          title: tMembers.titleInactive,
          members: stateMembers(inactiveEmployees, "inactive"),
        };
      case "vacation":
        return {
          title: tMembers.titleVacation,
          members: leaveBucketMembers(vacationPeople, "vacation"),
        };
      case "absent":
        return {
          title: tMembers.titleAbsent,
          members: leaveBucketMembers(absentPeople, "absent"),
        };
      default:
        return null;
    }
  }, [
    memberModal,
    employees,
    activeEmployees,
    inactiveEmployees,
    employeeById,
    vacationPeople,
    absentPeople,
    tAccountStatus,
    tMembers,
    tBadges,
  ]);

  const editProject = projectList.find((p) => p.id === editProjectId) ?? null;
  const overviewProject = projectList.find((p) => p.id === overviewProjectId) ?? null;

  /** Legacy fallback: task assignees + frontend assigned employees as a stand-in for the assignment history. */
  const memberRefsFor = useCallback(
    (projectId: string) => {
      const byId = new Map(employees.map((e) => [e.id, e]));
      const seen = new Map<string, ProjectMemberRef>();
      for (const task of tasksByProject.get(projectId) ?? []) {
        if (task.assignee_id && !seen.has(task.assignee_id)) {
          const u = byId.get(task.assignee_id);
          seen.set(task.assignee_id, {
            id: task.assignee_id,
            userId: task.assignee_id,
            name: u ? `${u.first_name} ${u.last_name}` : "—",
            avatarUrl: u?.avatarUrl ?? undefined,
          });
        }
      }
      for (const [memberKey, pId] of Object.entries(employeeProjects)) {
        if (pId === projectId) {
          const u = byId.get(memberKey);
          if (u && !seen.has(u.id)) {
            seen.set(u.id, {
              id: u.id,
              userId: u.id,
              name: `${u.first_name} ${u.last_name}`,
              avatarUrl: u?.avatarUrl ?? undefined,
            });
          }
        }
      }
      return [...seen.values()];
    },
    [employees, tasksByProject, employeeProjects],
  );

  /** Assignment-backed refs win once loaded; task assignees cover projects with no assignment rows yet. */
  const currentRefsFor = useCallback(
    (projectId: string) =>
      assignmentRefs && assignmentRefs.projectId === projectId
        ? assignmentRefs.current.length > 0
          ? assignmentRefs.current
          : memberRefsFor(projectId)
        : memberRefsFor(projectId),
    [assignmentRefs, memberRefsFor],
  );
  const formerRefsFor = useCallback(
    (projectId: string) =>
      assignmentRefs && assignmentRefs.projectId === projectId ? assignmentRefs.former : undefined,
    [assignmentRefs],
  );

  const overviewMembers = useMemo(
    () => (overviewProject ? currentRefsFor(overviewProject.id) : undefined),
    [overviewProject, currentRefsFor],
  );
  const overviewFormerMembers = useMemo(
    () => (overviewProject ? formerRefsFor(overviewProject.id) : undefined),
    [overviewProject, formerRefsFor],
  );

  /** Card button 1: select the project's group room; a missing one pops the empty state. */
  const openProjectChat = useCallback(
    async (project: ProjectRow) => {
      const res = await findProjectRoomAction(project.id);
      if (res.ok) {
        openChat(res.data.id);
        return;
      }
      if (res.code === "PROJECT_ROOM_NOT_FOUND" || res.code === "NOT_FOUND") {
        setNoChatProject(project);
        return;
      }
      showError(errorMessage(dict.errors, res.code));
    },
    [openChat, dict.errors, showError],
  );

  /** Card button 2: the project's material consumption (GET /materials/consumption?projectId=). */
  const openProjectMaterials = useCallback(
    async (project: ProjectRow) => {
      setJobsProject(project);
      setJobsRows(null);
      const res = await getProjectMaterialConsumptionAction(project.id);
      if (!res.ok) {
        setJobsProject(null);
        showError(errorMessage(dict.errors, res.code));
        return;
      }
      setJobsRows(res.data);
    },
    [dict.errors, showError],
  );

  /** People behind a screenshot-219 badge click: the project roster filtered by today's state. */
  const cardBucketPeople = useCallback(
    (projectId: string, bucket: Exclude<MemberBucket, "all">): ModalMember[] => {
      const roster = projectMembers(projectId);
      const toneFor =
        bucket === "active" ? "green" : bucket === "inactive" ? "red" : bucket === "vacation" ? "orange" : "purple";
      const statusLabel =
        bucket === "active" ? tBadges.active : bucket === "inactive" ? tBadges.inactive : bucket === "vacation" ? tBadges.vacation : tBadges.absent;
      const match = (id: string) =>
        bucket === "active"
          ? activeIds.has(id) && !onVacationIds.has(id) && !absentIds.has(id)
          : bucket === "inactive"
            ? inactiveIds.has(id) && !onVacationIds.has(id) && !absentIds.has(id)
            : bucket === "vacation"
              ? onVacationIds.has(id)
              : absentIds.has(id);
      return roster.filter((m) => match(m.id)).map((m) => ({ ...m, tone: toneFor, statusLabel }));
    },
    [projectMembers, onVacationIds, absentIds, activeIds, inactiveIds, tBadges],
  );

  /** Counts for the 4 card badges (active · inactive · vacation · absent). */
  const cardBucketCounts = useCallback(
    (projectId: string): [number, number, number, number] =>
      (["active", "inactive", "vacation", "absent"] as const).map((b) =>
        cardBucketPeople(projectId, b).length,
      ) as [number, number, number, number],
    [cardBucketPeople],
  );

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Colour-block header band: the overview in the landing language. */}
      <div className="relative overflow-hidden rounded-[32px] bg-loop-orange px-6 py-7 text-loop-navy shadow-[0_18px_44px_rgba(8,26,42,0.4)] sm:px-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full border-[14px] border-loop-navy/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-2 top-16 h-28 w-28 rounded-full border-[10px] border-dashed border-loop-navy/20"
        />
        <p className="loop-eyebrow text-loop-navy/70">LOOP9</p>
        <h1 className="loop-display relative mt-2 text-5xl sm:text-6xl">
          {dict.dashboard.sidebar.overview}
        </h1>
        <p className="relative mt-3 text-base font-extrabold text-loop-navy/85">
          {activeEmployees.length} {tBadges.active} · {employees.length} {tBadges.employees}
        </p>
      </div>
      {/* Mobile action bar — on md+ the CTAs and search host in the shell top bar next to the logo. */}
      <div className="md:hidden space-y-3">

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          {/* Three CTAs: equal thirds on mobile; the shell top bar hosts them from md up. */}
          <div
            role="group"
            className="grid grid-cols-3 sm:flex gap-2 sm:gap-3"
          >
            <button
              type="button"
              onClick={() => setJobTitlesOpen(true)}
              className={ctaClass}
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <circle cx="8.5" cy="11" r="2.2" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M6.4 17c.9-1.3 2.1-1.6 2.6-1.6s1.4.3 2.3 1.6M14 9.5h4M14 13.5h4" />
              </svg>
              <span>{dict.dashboard.jobTitles.cta}</span>
            </button>
            <button
              type="button"
              onClick={() => setNewProjectOpen(true)}
              className={ctaClass}
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                <path strokeLinecap="round" d="M12 11.5v5M9.5 14h5" />
              </svg>
              <span>{dict.dashboard.sidebar.addProject}</span>
            </button>
            <button
              type="button"
              onClick={() => openChat()}
              className={`relative ${ctaClass}`}
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              <span>{dict.dashboard.sidebar.messages}</span>
              {unreadMessages > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-loop-coral text-[10px] font-extrabold flex items-center justify-center">
                  {unreadMessages}
                </span>
              )}
            </button>
          </div>

          {/* Search: mobile/tablet only — from md up the shell top bar owns it (results counter stays here). */}
          <div className="relative w-full sm:w-72 sm:ml-auto">
            <svg className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-loop-ink-soft" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={dict.dashboard.searchPlaceholder}
              aria-label={dict.dashboard.searchPlaceholder}
              className={`${inputClass} !pl-10 !pr-14 border-transparent`}
            />
            <span
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-extrabold text-loop-ink-soft tabular-nums whitespace-nowrap"
              aria-live="polite"
            >
              {filteredProjects.length} / {projectList.length}
            </span>
          </div>
        </div>
      </div>

      {/* Figma row: tapping a tile lists the people behind its number. */}
      <div role="group" aria-label={dict.dashboard.sidebar.overview} className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3">
        <StatTile
          label={tBadges.employees}
          value={employees.length}
          dot="#8ecfe8"
          filled
          darkText
          onClick={() => setMemberModal("all")}
        />
        <StatTile
          label={tBadges.active}
          value={activeEmployees.length}
          dot="#0e7c4a"
          filled
          onClick={() => setMemberModal("active")}
        />
        <StatTile
          label={tBadges.inactive}
          value={inactiveEmployees.length}
          dot="#c93b3b"
          filled
          onClick={() => setMemberModal("inactive")}
        />
        <StatTile
          label={tBadges.vacation}
          value={vacationPeople.length}
          dot="#e9b44c"
          filled
          darkText
          attention={vacationPeople.some((l) => l.status === "pending")}
          onClick={() => setMemberModal("vacation")}
        />
        <StatTile
          label={tBadges.absent}
          value={absentPeople.length}
          dot="#16334d"
          filled
          attention={absentPeople.some((l) => l.status === "pending")}
          onClick={() => setMemberModal("absent")}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
        {filteredProjects.map((project) => {
          const projectTasks = (tasksByProject.get(project.id) ?? []).filter((x) => x.status !== "cancelled");
          const done = projectTasks.filter((x) => x.status === "done").length;
          const open = projectTasks.length - done;
          return (
            <div
              key={project.id}
              role="link"
              tabIndex={0}
              aria-label={project.name}
              onClick={() => setTeamModalProject(project)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setTeamModalProject(project);
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropTargetId !== project.id) setDropTargetId(project.id);
              }}
              onDragLeave={() => setDropTargetId((cur) => (cur === project.id ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                setDropTargetId(null);
                const employeeId =
                  e.dataTransfer.getData("application/x-counted-employee") || e.dataTransfer.getData("text/plain");
                if (employeeId) handleDropEmployee(project, employeeId);
              }}
              className={`bg-loop-cream rounded-[28px] p-5 sm:p-6 flex flex-col justify-between transition-all duration-200 cursor-pointer text-loop-navy ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.35)] hover:-translate-y-1 hover:shadow-[0_22px_48px_rgba(8,26,42,0.45)] hover:ring-4 hover:ring-loop-orange/50 ${
                dropTargetId === project.id ? "!ring-4 !ring-loop-orange" : ""
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                {projectTasks.length > 0 ? (
                  <div className="inline-flex items-center rounded-full overflow-hidden font-extrabold text-white text-sm shadow-sm">
                    <span title={tCard.openTasks} className="bg-loop-coral px-3.5 py-1.5">
                      {open}
                    </span>
                    <span title={tCard.doneTasks} className="bg-loop-green px-3.5 py-1.5 tracking-wider">
                      {project.code}
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center bg-loop-navy text-loop-cream font-extrabold text-sm px-3.5 py-1.5 rounded-full shadow-sm tracking-wider">
                    {project.code}
                  </div>
                )}

                {(() => {
                  const [aC, iC, vC, abC] = cardBucketCounts(project.id);
                  const cfgs = [
                    { bucket: "active", count: aC, bg: "#0e7c4a", label: tBadges.active },
                    { bucket: "inactive", count: iC, bg: "#c93b3b", label: tBadges.inactive },
                    { bucket: "vacation", count: vC, bg: "#e9b44c", label: tBadges.vacation },
                    { bucket: "absent", count: abC, bg: "#16334d", label: tBadges.absent },
                  ] as const;
                  return (
                    <div className="flex items-center gap-1">
                      {cfgs.map((cfg) => (
                        <button
                          key={cfg.bucket}
                          type="button"
                          title={`${cfg.label}: ${cfg.count}`}
                          aria-label={`${project.name} · ${cfg.label}: ${cfg.count}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCardBucketModal({ projectId: project.id, bucket: cfg.bucket });
                          }}
                          className="admin-focus w-10 h-10 shrink-0 rounded-full text-white text-[11px] font-extrabold flex items-center justify-center shadow-sm transition-transform hover:-translate-y-0.5 active:scale-95 cursor-pointer"
                          style={{ backgroundColor: cfg.bg }}
                        >
                          {cfg.count}
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>

              <div className="w-full border-t-2 border-loop-cream-dim mb-4" />

              <div className="py-2 mb-4 flex-1">
                <span className="loop-display block text-2xl sm:text-[1.7rem]">{project.name}</span>
                <span className="block text-sm font-semibold text-loop-ink-soft mt-1">{project.address || tCard.streetPlaceholder}</span>
              </div>

              {/* Screenshot 219, bottom strip left to right: chat · materials · overview · edit · calendar. */}
              <div className="w-full flex items-stretch gap-2">
                <button
                  type="button"
                  title={dict.dashboard.sidebar.messages}
                  aria-label={dict.dashboard.sidebar.messages}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openProjectChat(project);
                  }}
                  className="admin-focus relative flex-1 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                  </svg>
                  {unreadMessages > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-loop-coral border-2 border-loop-cream rounded-full text-[9px] font-bold flex items-center justify-center">
                      {unreadMessages}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  title={dict.dashboard.materials.title}
                  aria-label={dict.dashboard.materials.title}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openProjectMaterials(project);
                  }}
                  className="admin-focus relative flex-1 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </button>
                <button
                  type="button"
                  title={dict.dashboard.sidebar.overview}
                  aria-label={dict.dashboard.sidebar.overview}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOverviewProjectId(project.id);
                  }}
                  className="admin-focus relative flex-1 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  {open > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-loop-coral border-2 border-loop-cream rounded-full text-[9px] font-bold flex items-center justify-center">
                      {open}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  title={tCard.tasks}
                  aria-label={`${tCard.tasks}: ${project.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setTasksProject(project);
                  }}
                  className="admin-focus flex-1 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer [&_svg]:w-5 [&_svg]:h-5"
                >
                  {/* Checklist / tasks icon */}
                  <svg fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
                    <rect x="9" y="3" width="6" height="4" rx="1" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4" />
                  </svg>
                </button>
                <button
                  type="button"
                  title={tCard.calendar}
                  aria-label={tCard.calendar}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCalendarProject(project);
                  }}
                  className="admin-focus flex-1 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer [&_svg]:w-5 [&_svg]:h-5"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}

        {filteredProjects.length === 0 && (
          <div className="col-span-full py-16 text-center text-loop-cream/70 bg-white/5 rounded-[28px] border border-white/10">
            <p className="loop-display text-2xl">{tCard.noProjects}</p>
          </div>
        )}
      </div>

      <JobTitlesModal
        open={jobTitlesOpen}
        onClose={() => setJobTitlesOpen(false)}
        titles={jobTitles}
        onAdd={handleAddJobTitle}
        onRename={handleRenameJobTitle}
        onDelete={handleDeleteJobTitle}
      />

      <EmployeeStateModal
        open={!!memberModalData}
        onClose={() => setMemberModal(null)}
        title={memberModalData?.title ?? ""}
        members={memberModalData?.members ?? []}
        projects={projectList.map((p) => ({ id: p.id, name: p.name }))}
        showToolbar={memberModal === "all"}
        assignedProjects={employeeProjects}
        onAssignProject={handleAssignEmployeeProject}
      />

      <EmployeeStateModal
        open={!!cardBucketModal}
        onClose={() => setCardBucketModal(null)}
        title={
          cardBucketModal
            ? (cardBucketModal.bucket === "active"
              ? tBadges.active
              : cardBucketModal.bucket === "inactive"
                ? tBadges.inactive
                : cardBucketModal.bucket === "vacation"
                  ? tBadges.vacation
                  : tBadges.absent)
            : ""
        }
        members={cardBucketModal ? cardBucketPeople(cardBucketModal.projectId, cardBucketModal.bucket) : []}
        projects={projectList.map((p) => ({ id: p.id, name: p.name }))}
        showToolbar={false}
        assignedProjects={employeeProjects}
        onAssignProject={handleAssignEmployeeProject}
      />


      {/* Screenshot 219 chat button on a room-less project: info popup, nothing to open. */}
      <Modal
        open={!!noChatProject}
        onClose={() => setNoChatProject(null)}
        closeLabel={dict.dashboard.ui.close}
        title={tCard.noChatTitle}
        maxWidth="max-w-sm"
      >
        <div className="flex flex-col gap-5 text-center">
          <p className="text-sm text-gray-600">{tCard.noChat}</p>
          <button type="button" data-autofocus onClick={() => setNoChatProject(null)} className={buttonClass.primary}>
            {dict.dashboard.ui.close}
          </button>
        </div>
      </Modal>

      {editProject && (
        <EditProjectModal
          open
          onClose={closeEdit}
          project={editProject}
        />
      )}

      {overviewProject && (
        <ProjectOverviewModal
          open
          onClose={closeOverview}
          project={overviewProject}
          clients={clients}
          members={overviewMembers ?? []}
          formerMembers={overviewFormerMembers}
          badgeCounts={cardBucketCounts(overviewProject.id)}
        />
      )}

      {/* New project: full creation flow in a cancelable modal — no dedicated page. */}
      <Modal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        closeLabel={dict.dashboard.ui.close}
        title={dict.dashboard.projectForm.titleNew}
        maxWidth="max-w-2xl"
      >
        <div className="max-h-[calc(90dvh-8rem)] min-h-[40dvh] overflow-y-auto no-scrollbar -mx-1 px-1">
          <ProjectForm
            key={newProjectOpen ? "open" : "closed"}
            initial={emptyProjectValues()}
            submitLabel={dict.dashboard.projectForm.create}
            onSubmit={async (input) => {
              const res = await createProjectAction(input);
              if (!res.ok) return res;
              setLocalProjects((prev) => [...prev, res.data]);
              setNewProjectOpen(false);
              // Post-creation confirmation: QR share screen first, then "Go home".
              router.push(`/${locale}/dashboard/projects/created/${res.data.id}`);
              router.refresh();
              return { ok: true };
            }}
          />
        </div>
      </Modal>

      {/* To-Dos button: the project's tasks, managed in a cancelable modal. */}
      <Modal
        open={!!tasksProject}
        onClose={() => setTasksProject(null)}
        closeLabel={dict.dashboard.ui.close}
        title={tasksProject ? `${tCard.tasks} · ${tasksProject.name}` : tCard.tasks}
        maxWidth="max-w-4xl"
      >
        {tasksProject && (
          <div className="max-h-[calc(90dvh-8rem)] overflow-y-auto no-scrollbar -mx-1 px-1">
            <TaskInspector
              projectId={tasksProject.id}
              project={tasksProject}
              tasks={tasksByProject.get(tasksProject.id) ?? []}
              people={employees.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}` }))}
              employees={employees}
            />
          </div>
        )}
      </Modal>

      {jobsProject && (
        <ProjectMaterialsModal
          open
          onClose={() => setJobsProject(null)}
          project={jobsProject}
          rows={jobsRows}
          names={employeeNames}
          employees={employees}
        />
      )}

      {calendarProject && (
        <ProjectCalendarModal
          open
          onClose={() => setCalendarProject(null)}
          project={calendarProject}
        />
      )}

      {/* Project card click: screenshot-223 dark grid of the roster, state-bordered avatars. */}
      {teamModalProject && (
        <ProjectEmployeesModal
          open
          onClose={() => setTeamModalProject(null)}
          title={teamModalProject.name}
          members={rosterWithState(teamModalProject.id)}
          onDragStartEmployee={onEmployeeDragStart}
          ghost={!!draggingEmployee}
          projects={projectList.map((p) => ({ id: p.id, name: p.name }))}
          assignments={employeeProjects}
          onMoveEmployee={handleMoveEmployee}
          onRemoveFromProject={handleRemoveEmployeeProject}
        />
      )}

      {toast}
    </div>
  );
}
