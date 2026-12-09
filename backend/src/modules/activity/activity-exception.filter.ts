import { Catch, HttpException, Injectable, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { ActivityLogService } from './activity-log.service.js';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';

/** Structural subset of the Express adapter's response — avoids a platform package dependency. */
interface ExpressLikeResponse {
  headersSent?: boolean;
  end: () => void;
  status: (statusCode: number) => { json: (body: unknown) => void };
}

interface LoggedRequest {
  url?: string;
  method?: string;
  ip?: string;
  user?: { sub?: string };
  headers?: Record<string, unknown>;
}

interface HttpErrorResponse {
  code?: string;
  message?: string | string[];
  statusCode?: number;
  error?: string;
}

interface ExceptionDescription {
  statusCode: number;
  code?: string;
  message: string;
}

/**
 * ActivityExceptionFilter — global catch-all that records failed requests
 * (HTTP 5xx and unhandled errors) into the activity log, then delegates the
 * response to Nest's default behaviour via BaseExceptionFilter. Expected
 * client errors (4xx) are not recorded; background job faults are logged by
 * their own call sites. Health probes are skipped.
 */
@Injectable()
@Catch()
export class ActivityExceptionFilter extends BaseExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ActivityExceptionFilter.name);

  constructor(
    private readonly activity: ActivityLogService,
    private readonly contextStorage: RequestContextStorage,
  ) {
    // No explicit super() application reference: BaseExceptionFilter receives
    // its HttpAdapterHost through property-injected metadata (inherited).
    super();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    try {
      this.record(exception, host);
    } catch (error) {
      this.logger.warn(
        `Failed to record activity for a failed request: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const described = this.describe(exception);
    // The injected adapter is normally present (property metadata inherited
    // from BaseExceptionFilter); reply defensively if the DI ever fails, so a
    // failing filter can never hang or mask the original error.
    if (this.httpAdapterHost?.httpAdapter || this.applicationRef) {
      super.catch(exception, host);
      return;
    }
    this.replyDirectly(
      exception instanceof HttpException
        ? described
        // Nest's default answer for unknown errors never leaks internal details.
        : { ...described, message: 'Internal server error' },
      host,
    );
  }

  private describe(exception: unknown): ExceptionDescription {
    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      const structured = typeof response === 'object' && response !== null ? (response as HttpErrorResponse) : undefined;
      const rawMessage = structured?.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.join(', ')
        : rawMessage ?? exception.message;
      return {
        statusCode: exception.getStatus(),
        code: structured?.code,
        message,
      };
    }
    return {
      statusCode: 500,
      code: undefined,
      message: exception instanceof Error ? exception.message || 'Internal server error' : 'Internal server error',
    };
  }

  private replyDirectly(described: ExceptionDescription, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ExpressLikeResponse>();
    const body = described.code
      ? { code: described.code, message: described.message, statusCode: described.statusCode }
      : { statusCode: described.statusCode, message: described.message };
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(described.statusCode).json(body);
  }

  private record(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<LoggedRequest | undefined>();
    const path = request?.url ?? '';
    if (path.startsWith('/health')) return;

    const described = this.describe(exception);
    // Expected client errors (4xx) stay out of the log; server faults always land.
    if (described.statusCode < 500) return;

    const stored = this.contextStorage.get();
    const headerRequestId = request?.headers?.['x-request-id'];
    this.activity.error({
      code: described.code ?? 'INTERNAL_ERROR',
      message: described.message,
      stack: exception instanceof Error ? exception.stack ?? null : null,
      statusCode: described.statusCode,
      path,
      method: request?.method ?? null,
      userId: stored?.userId ?? request?.user?.sub ?? null,
      requestId: stored?.requestId ?? (typeof headerRequestId === 'string' ? headerRequestId : null),
      ip: stored?.ip ?? (typeof request?.ip === 'string' ? request.ip : null),
      context: { exceptionType: exception instanceof Error ? exception.name : typeof exception },
    });
  }
}
