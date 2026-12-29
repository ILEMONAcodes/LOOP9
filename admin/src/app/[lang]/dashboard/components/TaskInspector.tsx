"use client";

import React, { useMemo, useState, useEffect } from "react";
import Image from "next/image";
import { useI18n } from "@/context/I18nContext";
import type { ChecklistItem, ProjectRow, TaskRow, TaskStatus, UserRow } from "@/lib/api/types";
import {
  createTaskAction,
  setTaskStatusAction,
  assignTaskAction,
  addChecklistItemAction,
  toggleChecklistItemAction,
  deleteChecklistItemAction,
} from "@/lib/actions/tasks";
import { Avatar, useToast } from "./ui";
import { EmployeeProfileModal, type EmployeeProfileRef } from "./EmployeeProfileModal";

export interface Person {
  id: string;
  name: string;
}

interface TaskMediaItem {
  id: string;
  url?: string;
  created_at: string;
  uploader_id: string;
  content_type: string;
}

function toYMD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateLocalized(ymd: string, locale: string): string {
  const parts = ymd.split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(d);
  }
  return ymd;
}

function formatDayAndDateHeader(ymd: string, locale: string): string {
  const parts = ymd.split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return new Intl.DateTimeFormat(locale, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(d);
  }
  return ymd;
}

export function TaskInspector({
  projectId,
  project,
  tasks: initialTasks,
  employees = [],
}: {
  projectId: string;
  project?: ProjectRow;
  tasks: TaskRow[];
  people?: Person[];
  employees?: UserRow[];
}) {
  const { locale, dict } = useI18n();
  const { showSuccess, showError } = useToast();

  const isDe = locale === "de";
  const isZh = locale === "zh";

  // Real backend tasks state - adjusted when initialTasks prop changes
  const [prevInitialTasks, setPrevInitialTasks] = useState(initialTasks);
  const [taskList, setTaskList] = useState<TaskRow[]>(initialTasks);
  if (initialTasks !== prevInitialTasks) {
    setPrevInitialTasks(initialTasks);
    setTaskList(initialTasks);
  }

  // Map employee details for quick lookup
  const employeeMap = useMemo(() => {
    const map = new Map<string, UserRow>();
    for (const emp of employees) {
      map.set(emp.id, emp);
    }
    return map;
  }, [employees]);

  // Selected date filter
  const [selectedDay, setSelectedDay] = useState<string>("all");

  // Date options derived from project start/created date and task dates
  const projectCreatedAt = project?.created_at;
  const dateOptions = useMemo(() => {
    const now = new Date();
    const todayStr = toYMD(now);
    const set = new Set<string>();
    set.add(todayStr);

    for (const t of taskList) {
      if (t.created_at) {
        set.add(t.created_at.slice(0, 10));
      }
      if (t.due_date) {
        set.add(t.due_date.slice(0, 10));
      }
    }
    if (projectCreatedAt) {
      set.add(projectCreatedAt.slice(0, 10));
    }

    const sorted = Array.from(set).sort().reverse();
    return sorted.map((ymd) => ({
      ymd,
      label: ymd === todayStr
        ? `${isDe ? "Heute" : isZh ? "今天" : "Today"} (${formatDateLocalized(ymd, locale)})`
        : formatDateLocalized(ymd, locale),
    }));
  }, [taskList, projectCreatedAt, locale, isDe, isZh]);

  // Filter non-cancelled tasks, optionally by date
  const visibleTasks = useMemo(() => {
    return taskList.filter((t) => {
      if (t.status === "cancelled") return false;
      if (selectedDay === "all") return true;
      const createdYMD = t.created_at ? t.created_at.slice(0, 10) : "";
      const dueYMD = t.due_date ? t.due_date.slice(0, 10) : "";
      return createdYMD === selectedDay || dueYMD === selectedDay;
    });
  }, [taskList, selectedDay]);

  // Selected active task
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const activeTask = useMemo(() => {
    if (activeTaskId) {
      const found = visibleTasks.find((t) => t.id === activeTaskId);
      if (found) return found;
    }
    return visibleTasks[0] ?? null;
  }, [visibleTasks, activeTaskId]);

  // Active task media and details fetched from server
  const activeId = activeTask?.id;
  const activeVersion = activeTask?.version;
  const [currentDetailsTaskId, setCurrentDetailsTaskId] = useState<string | null>(null);
  const [taskMedia, setTaskMedia] = useState<TaskMediaItem[]>([]);
  const [taskChecklist, setTaskChecklist] = useState<ChecklistItem[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);

  useEffect(() => {
    if (!activeId) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) setLoadingDetails(true);
    }, 0);

    fetch(`/api/tasks/${activeId}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { task: TaskRow; media: TaskMediaItem[] };
      })
      .then((data) => {
        if (cancelled || !data) return;
        setTaskMedia(data.media || []);
        setTaskChecklist(data.task?.checklist || []);
        setCurrentDetailsTaskId(activeId);
      })
      .catch(() => {
        if (!cancelled) {
          setTaskMedia([]);
          setTaskChecklist([]);
          setCurrentDetailsTaskId(activeId);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeId, activeVersion]);

  const displayedMedia = activeId && currentDetailsTaskId === activeId ? taskMedia : [];
  const displayedChecklist =
    activeId && currentDetailsTaskId === activeId
      ? taskChecklist
      : (activeTask?.checklist || []);

  // Employee profile modal
  const [profileModal, setProfileModal] = useState<EmployeeProfileRef | null>(null);

  // New task and checklist item inputs
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newChecklistLabel, setNewChecklistLabel] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Add task handler
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || submitting) return;

    setSubmitting(true);
    const res = await createTaskAction({ projectId, title });
    setSubmitting(false);

    if (res.ok) {
      setTaskList((prev) => [res.data, ...prev]);
      setActiveTaskId(res.data.id);
      setNewTaskTitle("");
      showSuccess(isDe ? "Aufgabe erstellt" : "Task created");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  // Cancel/delete task handler
  const handleCancelTask = async (task: TaskRow) => {
    const res = await setTaskStatusAction(task.id, task.version, task.status, "cancelled");
    if (res.ok) {
      setTaskList((prev) => prev.filter((t) => t.id !== task.id));
      if (activeTaskId === task.id) {
        setActiveTaskId(null);
      }
      showSuccess(isDe ? "Aufgabe gelöscht" : "Task deleted");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  // Status transition handler
  const handleToggleStatus = async (task: TaskRow) => {
    let nextStatus: TaskStatus = "in_progress";
    if (task.status === "open") nextStatus = "in_progress";
    else if (task.status === "in_progress") nextStatus = "done";
    else if (task.status === "done") nextStatus = "open";

    const res = await setTaskStatusAction(task.id, task.version, task.status, nextStatus);
    if (res.ok) {
      setTaskList((prev) => prev.map((t) => (t.id === task.id ? res.data : t)));
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  // Checklist handlers
  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTask || !newChecklistLabel.trim()) return;
    const label = newChecklistLabel.trim();
    setNewChecklistLabel("");

    const res = await addChecklistItemAction(activeTask.id, label);
    if (res.ok) {
      setCurrentDetailsTaskId(activeTask.id);
      setTaskChecklist((prev) => [...prev, res.data as ChecklistItem]);
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleToggleChecklist = async (item: ChecklistItem) => {
    if (!activeTask) return;
    const nextVal = !item.is_done;
    setTaskChecklist((prev) =>
      prev.map((ci) => (ci.id === item.id ? { ...ci, is_done: nextVal } : ci))
    );

    const res = await toggleChecklistItemAction(activeTask.id, item.id, nextVal);
    if (!res.ok) {
      // Revert on failure
      setTaskChecklist((prev) =>
        prev.map((ci) => (ci.id === item.id ? { ...ci, is_done: item.is_done } : ci))
      );
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleDeleteChecklist = async (itemId: string) => {
    if (!activeTask) return;
    setTaskChecklist((prev) => prev.filter((ci) => ci.id !== itemId));

    const res = await deleteChecklistItemAction(activeTask.id, itemId);
    if (!res.ok) {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  // Assignee change handler
  const handleAssign = async (assigneeId: string | null) => {
    if (!activeTask) return;
    const res = await assignTaskAction(activeTask.id, activeTask.version, assigneeId);
    if (res.ok) {
      setTaskList((prev) => prev.map((t) => (t.id === activeTask.id ? res.data : t)));
      showSuccess(isDe ? "Zuweisung aktualisiert" : "Assignment updated");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const activeAssignee = activeTask?.assignee_id ? employeeMap.get(activeTask.assignee_id) : null;
  const activeDateDisplay = activeTask?.created_at
    ? formatDateLocalized(activeTask.created_at.slice(0, 10), locale)
    : "";

  return (
    <>
      <div className="w-full bg-loop-cream rounded-[28px] sm:rounded-[32px] p-4 sm:p-7 space-y-6 text-loop-navy ring-1 ring-loop-cream-dim shadow-[0_18px_44px_rgba(8,26,42,0.3)]">
        {/* Top Header: Selected Date & Day of Week as Header + Date Range Dropdown */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b-2 border-loop-cream-dim/70">
          <div>
            <h2 className="loop-display text-3xl sm:text-4xl text-loop-navy">
              {selectedDay === "all"
                ? (isDe ? "Alle Aufgaben" : isZh ? "所有任务" : "All Tasks")
                : formatDayAndDateHeader(selectedDay, locale)}
            </h2>
            <p className="text-sm font-bold text-loop-ink-soft mt-1.5">
              {isDe ? "Aufgaben & To-Dos für dieses Projekt" : isZh ? "该项目的任务与待办事项" : "Tasks & To-Dos for this project"}
            </p>
          </div>

          {/* Date Filter Dropdown */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-loop-ink-soft">
              {isDe ? "Filter:" : "Filter:"}
            </span>
            <select
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
              className="min-h-11 px-4 pr-9 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-extrabold text-loop-navy focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20 cursor-pointer"
            >
              <option value="all">{isDe ? "Alle Daten" : isZh ? "全部日期" : "All dates"}</option>
              {dateOptions.map((d) => (
                <option key={d.ymd} value={d.ymd}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Two-Column Layout (Matching Screenshot 222) */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] gap-6 items-start">
          {/* Left Column: Add Task / Todo + Task List */}
          <div className="space-y-4">
            {/* Top Form: Add Task with Green Button */}
            <form onSubmit={handleAddTask} className="flex items-center gap-2">
              <input
                type="text"
                placeholder={isDe ? "To-Do oder Aufgabe eingeben..." : "Enter to-do or task..."}
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                disabled={submitting}
                className="flex-1 min-h-11 px-5 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20"
              />
              <button
                type="submit"
                disabled={!newTaskTitle.trim() || submitting}
                title={isDe ? "Aufgabe hinzufügen" : "Add task"}
                className="admin-focus w-11 h-11 rounded-full bg-loop-green hover:bg-[#0a6339] disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 shadow transition active:scale-95 cursor-pointer"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </button>
            </form>

            {/* Task list with red dots and delete icons (Screenshot 222 left) */}
            <div className="space-y-2.5 max-h-[550px] overflow-y-auto no-scrollbar pr-0.5">
              {visibleTasks.length === 0 ? (
                <div className="p-10 text-center bg-white/50 rounded-[28px] border-2 border-dashed border-loop-cream-dim text-sm font-bold text-loop-ink-soft">
                  {isDe ? "Keine Aufgaben vorhanden." : "No tasks found."}
                </div>
              ) : (
                visibleTasks.map((t) => {
                  const isSelected = activeTask?.id === t.id;
                  const isDone = t.status === "done";
                  return (
                    <div
                      key={t.id}
                      onClick={() => setActiveTaskId(t.id)}
                      className={`group p-3 rounded-[28px] border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                        isSelected
                          ? "bg-loop-cream border-loop-orange shadow-md ring-2 ring-loop-orange/20"
                          : "bg-white/80 hover:bg-loop-cream border-loop-cream-dim shadow-xs"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {/* Red Dot (exact style from Screenshot 222; green if done) */}
                        <span
                          className={`w-3 h-3 rounded-full shrink-0 shadow-xs transition ${
                            isDone ? "bg-loop-green" : "bg-loop-coral"
                          }`}
                        />
                        <span
                          className={`text-xs font-bold truncate ${
                            isSelected ? "text-loop-navy" : "text-loop-ink-soft"
                          } ${isDone ? "line-through text-loop-ink-soft/70" : ""}`}
                        >
                          {t.title}
                        </span>
                      </div>

                      {/* Red Trash Delete Button (Screenshot 222) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCancelTask(t);
                        }}
                        title={isDe ? "Aufgabe löschen" : "Delete task"}
                        className="admin-focus w-11 h-11 rounded-full bg-loop-coral hover:bg-[#a92f2f] text-white flex items-center justify-center shrink-0 shadow transition active:scale-95 cursor-pointer"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Shows active task details, assigned employee, checklist, media, description */}
          <div className="space-y-6">
            {activeTask ? (
              <div className="bg-white/70 rounded-[28px] ring-1 ring-loop-cream-dim p-5 sm:p-6 space-y-5">
                {/* Header: Employee Avatar & Name (Left) + Status & Date on Right */}
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-loop-cream-dim flex-wrap">
                  {/* Clickable Employee Profile */}
                  {activeAssignee ? (
                    <button
                      type="button"
                      onClick={() =>
                        setProfileModal({
                          userId: activeAssignee.id,
                          name: `${activeAssignee.first_name} ${activeAssignee.last_name}`,
                          avatarUrl: activeAssignee.avatarUrl ?? undefined,
                        })
                      }
                      title={isDe ? "Mitarbeiterprofil anzeigen" : "View employee profile"}
                      className="flex items-center gap-2.5 p-1 rounded-xl hover:bg-loop-cream-dim/60 transition cursor-pointer text-left"
                    >
                      <Avatar
                        name={`${activeAssignee.first_name} ${activeAssignee.last_name}`}
                        src={activeAssignee.avatarUrl ?? undefined}
                        size={36}
                      />
                      <div className="min-w-0">
                        <span className="block text-xs font-bold text-loop-navy hover:text-loop-orange-deep truncate">
                          {activeAssignee.first_name} {activeAssignee.last_name}
                        </span>
                        <span className="block text-[10px] text-loop-ink-soft/70 font-medium">
                          {isDe ? "Zugewiesen (Mobile)" : "Assigned (Mobile)"}
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <select
                        onChange={(e) => handleAssign(e.target.value || null)}
                        defaultValue=""
                        className="min-h-11 text-sm font-bold text-loop-navy bg-white border-2 border-loop-cream-dim rounded-full px-3.5 focus:outline-none focus:border-loop-orange cursor-pointer"
                      >
                        <option value="">{isDe ? "+ Mitarbeiter zuweisen" : "+ Assign employee"}</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.first_name} {emp.last_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Status Toggle Button and Date */}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(activeTask)}
                      className={`admin-focus min-h-11 text-sm font-extrabold px-4 rounded-full transition cursor-pointer ${
                        activeTask.status === "done"
                          ? "bg-loop-green text-white hover:bg-[#0a6339]"
                          : activeTask.status === "in_progress"
                            ? "bg-loop-sky text-loop-navy hover:bg-loop-mustard"
                            : "bg-loop-cream-dim/40 text-loop-ink-soft border-loop-cream-dim hover:bg-loop-cream-dim/60"
                      }`}
                    >
                      {activeTask.status === "done"
                        ? (isDe ? "Erledigt ✓" : "Done ✓")
                        : activeTask.status === "in_progress"
                          ? (isDe ? "In Bearbeitung" : "In Progress")
                          : (isDe ? "Offen" : "Open")}
                    </button>

                    {activeDateDisplay && (
                      <span className="inline-flex min-h-11 items-center text-sm font-extrabold text-loop-navy bg-loop-cream-dim px-4 rounded-full tabular-nums">
                        {activeDateDisplay}
                      </span>
                    )}
                  </div>
                </div>

                {/* Task Title */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="loop-display text-2xl text-loop-navy">
                      {activeTask.title}
                    </h3>
                    {loadingDetails && (
                      <span className="text-[11px] text-loop-ink-soft/70 font-medium animate-pulse">
                        {isDe ? "Lade Details..." : "Loading details..."}
                      </span>
                    )}
                  </div>
                  {activeTask.description && (
                    <p className="text-sm font-medium text-loop-ink-soft mt-2 leading-relaxed bg-loop-cream p-4 rounded-3xl ring-1 ring-loop-cream-dim">
                      {activeTask.description}
                    </p>
                  )}
                </div>

                {/* Real Media Images (Photos from mobile technicians) */}
                {displayedMedia.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60">
                      {isDe ? "Dokumentationsfotos" : "Documentation Photos"}
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {displayedMedia.map((m) =>
                        m.url ? (
                          <div
                            key={m.id}
                            className="relative w-full h-48 sm:h-56 rounded-2xl overflow-hidden bg-loop-cream-dim/60 border border-loop-cream-dim shadow-xs"
                          >
                            <Image
                              src={m.url}
                              alt="Task attachment"
                              fill
                              className="object-cover"
                              unoptimized
                            />
                          </div>
                        ) : null
                      )}
                    </div>
                  </div>
                )}

                {/* Checklist / Sub-steps */}
                <div className="space-y-3 pt-4 border-t-2 border-loop-cream-dim/70">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60">
                      {isDe ? "Checkliste & Teilschritte" : "Checklist & Steps"}
                    </h4>
                    <span className="text-[11px] font-semibold text-loop-ink-soft/70 tabular-nums">
                      {displayedChecklist.filter((c) => c.is_done).length} / {displayedChecklist.length}
                    </span>
                  </div>

                  {/* Checklist items list */}
                  <div className="space-y-2">
                    {displayedChecklist.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-loop-cream-dim/40 hover:bg-loop-cream-dim/60/80 border border-loop-cream-dim transition"
                      >
                        <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.is_done}
                            onChange={() => handleToggleChecklist(item)}
                            className="h-5 w-5 shrink-0 rounded-md accent-[#0e7c4a] focus:ring-loop-orange cursor-pointer"
                          />
                          <span
                            className={`text-xs font-medium truncate ${
                              item.is_done ? "line-through text-loop-ink-soft/70" : "text-loop-navy"
                            }`}
                          >
                            {item.label}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => handleDeleteChecklist(item.id)}
                          className="text-loop-ink-soft/70 hover:text-loop-coral transition p-1"
                          title={isDe ? "Schritt entfernen" : "Delete step"}
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Add checklist item form */}
                  <form onSubmit={handleAddChecklist} className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      placeholder={isDe ? "+ Neuen Teilschritt hinzufügen..." : "+ Add new step..."}
                      value={newChecklistLabel}
                      onChange={(e) => setNewChecklistLabel(e.target.value)}
                      className="flex-1 min-h-11 px-4 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-semibold text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:border-loop-orange"
                    />
                    <button
                      type="submit"
                      disabled={!newChecklistLabel.trim()}
                      className="admin-focus min-h-11 px-5 rounded-full bg-loop-orange hover:bg-loop-mustard disabled:opacity-40 text-loop-navy text-sm font-extrabold transition cursor-pointer"
                    >
                      {isDe ? "Hinzufügen" : "Add"}
                    </button>
                  </form>
                </div>
              </div>
            ) : (
              <div className="p-14 px-6 text-center bg-white/50 rounded-[28px] border-2 border-dashed border-loop-cream-dim text-sm font-bold text-loop-ink-soft">
                {isDe
                  ? "Wählen Sie eine Aufgabe auf der linken Seite aus oder fügen Sie eine neue hinzu."
                  : "Select a task on the left or add a new one."}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Employee Profile Modal */}
      <EmployeeProfileModal
        open={!!profileModal}
        onClose={() => setProfileModal(null)}
        profile={profileModal}
      />
    </>
  );
}
