import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiUrl } from './config';
import { getOrCreateDeviceId } from './token-store';

/**
 * P4 (plan.md decision 11) — durable offline operation queue.
 *
 * - Durable: persisted in AsyncStorage, survives app kills; ops keep their
 *   op_id and device_seq so replays are idempotent (`sync_ledger` dedupe).
 * - Ordered: ops are flushed in device_seq order (§7 SYNC_SEQ_INVALID guards).
 * - Idempotent: op_id stays stable across retries; `duplicate` results with
 *   `original_status: 'applied'` still clear the queue (they are success).
 * - Retryable: network/5xx keep the op with exponential backoff; permanent
 *   rejections (conflict codes) are dropped and surfaced via listeners.
 */
const QUEUE_KEY = 'sync.queue.v2';

export type SyncOpType =
  | 'time.transition'
  | 'task.status_change'
  | 'task.checklist_toggle'
  | 'leave.request_create'
  | 'leave.request_cancel'
  | 'chat.message_send'
  | 'material.log_create';

export type PendingOp = {
  op_id: string;
  device_seq: number;
  op_type: SyncOpType;
  entity_key?: string | null;
  client_ts: string;
  payload: Record<string, unknown>;
  attempts: number;
  next_attempt_at?: number;
  last_error?: { code?: string; message?: string; occurred_at: string } | null;
};

export type QueueEvent =
  | { kind: 'updated'; pending: number; failed: number }
  | { kind: 'op_failed'; op: PendingOp; code?: string };

type BatchResult = {
  op_id: string;
  status: 'applied' | 'duplicate' | 'rejected' | 'skipped_dependency' | 'error';
  code?: string;
  retryable?: boolean;
  original_status?: string | null;
};

const MAX_ATTEMPTS_BACKOFF_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000] as const;

export function uuidv4(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  // Non-crypto fallback (RN web Hermes offers crypto.randomUUID in dev client builds).
  const rand = () => Math.floor(Math.random() * 16).toString(16);
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'
    .replace(/x/g, rand)
    .replace(/4/g, '4');
}

export class OfflineQueue {
  private queue: PendingOp[] = [];
  private loaded = false;
  private flushing = false;
  private listeners = new Set<(e: QueueEvent) => void>();

  subscribe(fn: (e: QueueEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: QueueEvent) {
    this.listeners.forEach((fn) => fn(e));
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    const raw = await AsyncStorage.getItem(QUEUE_KEY).catch(() => null);
    this.queue = raw ? (JSON.parse(raw) as PendingOp[]).sort((a, b) => a.device_seq - b.device_seq) : [];
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(this.queue)).catch(() => undefined);
  }

  async enqueue(
    opType: SyncOpType,
    payload: Record<string, unknown>,
    entityKey?: string,
  ): Promise<PendingOp> {
    await this.load();
    const nextSeq = this.queue.reduce((max, op) => Math.max(max, op.device_seq), 0) + 1;
    const op: PendingOp = {
      op_id: uuidv4(),
      device_seq: nextSeq,
      op_type: opType,
      entity_key: entityKey ?? null,
      client_ts: new Date().toISOString(),
      payload,
      attempts: 0,
      next_attempt_at: Date.now(),
    };
    this.queue.push(op);
    await this.persist();
    this.notifyCounts();
    void this.flush();
    return op;
  }

  private notifyCounts() {
    this.emit({ kind: 'updated', pending: this.queue.length, failed: this.queue.filter((o) => o.attempts > 0).length });
  }

  async pendingCount(): Promise<number> {
    await this.load();
    return this.queue.length;
  }

  async failedOps(): Promise<PendingOp[]> {
    await this.load();
    return this.queue.filter((o) => o.attempts > 0);
  }

  /** true when the error looks like a connectivity failure (no response). */
  static isNetworkError(e: unknown): boolean {
    return Boolean(e && typeof e === 'object' && 'response' in e === false && 'isAxiosError' in e);
  }

  /** Flush ops that are due; sequential batches of ≤100 ops (server limit). */
  async flush(force = false): Promise<void> {
    if (this.flushing) return;
    await this.load();
    if (!this.queue.length) return;
    if (this.queue.some((o) => o.attempts > 0 && !force && (o.next_attempt_at ?? 0) > Date.now())) {
      const due = force
        ? this.queue
        : this.queue.filter((o) => o.attempts === 0 || (o.next_attempt_at ?? 0) <= Date.now());
      if (!due.length) return;
      return this.flushBatch(due);
    }
    return this.flushBatch(this.queue);
  }

  private async flushBatch(batch: PendingOp[]): Promise<void> {
    this.flushing = true;
    try {
      const deviceId = await getOrCreateDeviceId();
      const chunk = batch.slice(0, 100);
      const body = {
        protocol_version: 1,
        device_id: deviceId,
        batch_id: uuidv4(),
        sent_at: new Date().toISOString(),
        operations: chunk.map((op) => ({
          op_id: op.op_id,
          device_seq: op.device_seq,
          op_type: op.op_type,
          entity_key: op.entity_key,
          client_ts: op.client_ts,
          payload: op.payload,
        })),
      };

      const { api } = await import('./api');
      const response = await (api as any).post(apiUrl('/sync/batch'), body);
      const results: BatchResult[] = response.data?.results ?? [];
      const byOp = new Map(results.map((r) => [r.op_id, r]));

      const remaining: PendingOp[] = [];
      for (const op of this.queue) {
        const result = byOp.get(op.op_id);
        if (!result) {
          // Not part of this batch (e.g. engine skipped earlier dependency).
          remaining.push(op);
          continue;
        }
        switch (result.status) {
          case 'applied':
            break; // settled — remove
          case 'duplicate':
            // Replay answered; applied duplicates are success, rejected ones are final.
            if (result.original_status === 'applied') break;
            remaining.push(op);
            break;
          case 'rejected':
            // Permanent per-op rejection: surfaced to the user, no retry storm.
            remaining.push({ ...op, attempts: 1, last_error: { code: result.code ?? 'REJECTED', occurred_at: new Date().toISOString() } });
            this.emit({ kind: 'op_failed', op, code: result.code });
            break;
          case 'skipped_dependency':
          case 'error':
          default: {
            const attempts = op.attempts + 1;
            const backoff = MAX_ATTEMPTS_BACKOFF_MS[Math.min(attempts - 1, MAX_ATTEMPTS_BACKOFF_MS.length - 1)];
            remaining.push({
              ...op,
              attempts,
              next_attempt_at: Date.now() + backoff,
              last_error: { code: result.code, occurred_at: new Date().toISOString() },
            });
            if (!result.retryable && result.status === 'error') {
              this.emit({ kind: 'op_failed', op, code: result.code });
            }
            break;
          }
        }
      }
      this.queue = remaining;
      await this.persist();
      this.notifyCounts();
    } catch {
      // Connectivity-level failure: keep everything, schedule backoff.
      this.queue = this.queue.map((op) => {
        const attempts = op.attempts + 1;
        const backoff = MAX_ATTEMPTS_BACKOFF_MS[Math.min(attempts - 1, MAX_ATTEMPTS_BACKOFF_MS.length - 1)];
        return { ...op, attempts, next_attempt_at: Date.now() + backoff };
      });
      await this.persist();
      this.notifyCounts();
    } finally {
      this.flushing = false;
    }
  }
}

export const offlineQueue = new OfflineQueue();
