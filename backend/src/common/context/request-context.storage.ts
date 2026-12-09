import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  userId: string;
  role: string;
  /** Company for this request. Background work sets it per organization. */
  organizationId?: string | null;
  /** Server-assigned or client-provided request correlation id (audit/activity logs). */
  requestId?: string | null;
  ip?: string | null;
}

@Injectable()
export class RequestContextStorage {
  private readonly storage = new AsyncLocalStorage<RequestContext>();

  run<T>(context: RequestContext, callback: () => T): T {
    return this.storage.run(context, callback);
  }

  get(): RequestContext | undefined {
    return this.storage.getStore();
  }
}
