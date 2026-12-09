export interface OutboxRecord {
  id: string;
  event_type: string;
  event_version: number;
  occurred_at: Date;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_seq: string | null;
  actor_id: string | null;
  actor_role: string | null;
  source: 'api' | 'sync' | 'job' | 'system';
  correlation_id: string;
  causation_id: string | null;
  payload: Record<string, unknown>;
  /** Retry counter at read time (NULL-safe new events): attempts after this failure = publish_attempts + 1. */
  publish_attempts?: number;
}

export interface DomainEventEnvelope {
  event_id: string;
  event_type: string;
  event_version: number;
  occurred_at: string;
  aggregate: { type: string; id: string; seq: number | null };
  actor: { id: string | null; role: string | null; source: OutboxRecord['source'] };
  correlation_id: string;
  causation_id: string | null;
  payload: Record<string, unknown>;
}

export interface ConsumerJob {
  consumer: string;
  event: DomainEventEnvelope;
}

export interface EventSubscription {
  eventType: string;
  consumer: string;
  queue: string;
}

export const EVENT_SUBSCRIPTIONS: readonly EventSubscription[] = [
  { eventType: 'time.shift.started', consumer: 'presence-broadcaster', queue: 'presence' },
  { eventType: 'time.state.changed', consumer: 'presence-broadcaster', queue: 'presence' },
  { eventType: 'time.shift.stopped', consumer: 'presence-broadcaster', queue: 'presence' },
  { eventType: 'time.corrected', consumer: 'presence-broadcaster', queue: 'presence' },
  { eventType: 'export.requested', consumer: 'export-worker', queue: 'export' },
  { eventType: 'leave.requested', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'leave.approved', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'leave.rejected', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'task.assigned', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'task.status.changed', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'chat.message.created', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'time.entry.corrected', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'time.shift.flagged', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'export.completed', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'employee.deactivated', consumer: 'notification-policy', queue: 'notifications' },
  { eventType: 'notification.requested', consumer: 'push-dispatcher', queue: 'notifications' },
];
