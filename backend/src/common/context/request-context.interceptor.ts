import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Observable, defer } from 'rxjs';
import { RequestContextStorage } from './request-context.storage.js';
import type { AuthenticatedUser } from '../../modules/auth/auth.types.js';

interface TrackedRequest {
  ip?: string;
  headers?: Record<string, unknown>;
  user?: AuthenticatedUser;
}

@Injectable()
export class RequestContextInterceptor implements NestInterceptor {
  constructor(private readonly contextStorage: RequestContextStorage) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<TrackedRequest>();
    const user = request?.user;
    if (!user) return next.handle();
    // Correlation id: prefer a client-provided UUID, else generate one; shared
    // by audit_log and activity_log rows so an error can be traced back to
    // the request (and the admin action) that caused it.
    const headerRequestId = request.headers?.['x-request-id'];
    const requestId =
      typeof headerRequestId === 'string'
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(headerRequestId)
        ? headerRequestId
        : randomUUID();
    return defer(() => this.contextStorage.run(
      {
        userId: user.sub,
        role: user.role,
        organizationId: user.org,
        requestId,
        ip: request.ip ?? null,
      },
      () => next.handle(),
    ));
  }
}
