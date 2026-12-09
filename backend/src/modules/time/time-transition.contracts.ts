import type { PoolClient } from 'pg';
import type { RequestContext } from '../../common/context/request-context.storage.js';
import type { TimeState, TransitionLocationDto } from './dto/time.dto.js';

export interface TimeTransitionContext extends RequestContext {
  /** Optional caller-owned client; its transaction lifecycle stays with the caller. */
  transactionClient?: PoolClient;
}

/**
 * Metadata needed when the transition originates from offline batch sync
 * (ARCHITECTURE.md §7 rule 6, DDS §5): the effective server-side instant is
 * carried in `occurredAt`, the client's claimed instant in `claimedAt`, the
 * ledger op id in `syncOpId`, and entries are stored with
 * `source = 'sync'`. REST omits all three.
 */
export interface ApplyTransitionCommand {
  targetUserId?: string;
  toState: Exclude<TimeState, 'idle'>;
  projectId?: string;
  location?: TransitionLocationDto;
  occurredAt?: Date;
  /** 'api' (default) | 'sync'. */
  source?: 'api' | 'sync';
  syncOpId?: string;
  claimedAt?: Date;
}
