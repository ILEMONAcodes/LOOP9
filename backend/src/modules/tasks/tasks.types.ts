export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled';

export interface TaskRecord {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  assignee_id: string | null;
  due_date: string | null;
  access_instructions: string | null;
  created_by: string;
  started_at: Date | null;
  completed_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface TaskChecklistItemRecord {
  id: string;
  task_id: string;
  position: number;
  label: string;
  is_done: boolean;
  done_at: Date | null;
  done_by: string | null;
  created_at: Date;
}

export interface TaskEventRecord {
  id: string;
  task_id: string;
  from_status: string | null;
  to_status: string;
  actor_id: string;
  at: Date;
  via: 'online' | 'sync';
}

export interface TaskWithDetails extends TaskRecord {
  checklist: TaskChecklistItemRecord[];
  events?: TaskEventRecord[];
}

export interface TaskContext {
  userId: string;
  role: string;
  /** Provenance of the outbox events written in this context (ARCH §5/§7). */
  source?: 'online' | 'sync';
  /** op_id when source='sync' (causation_id of emitted events). */
  causationId?: string | null;
}

export interface ChangeTaskStatusCommand {
  taskId: string;
  toStatus: TaskStatus;
  expectedVersion?: number;
  via?: 'online' | 'sync';
}

export interface ToggleChecklistCommand {
  taskId: string;
  itemId: string;
  isDone: boolean;
  via?: 'online' | 'sync';
}
