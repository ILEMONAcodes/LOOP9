import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';
import { NotificationsService } from '../notifications/services/notifications.service.js';

interface DueProjectReminder {
  id: string;
  name: string;
  code: string;
  reminder_date: string;
}

interface ManagerRecipient {
  id: string;
}

@Injectable()
export class ProjectReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectReminderService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    @Optional() private readonly transactions?: TransactionService,
  ) {}

  onModuleInit(): void {
    const intervalSeconds = Number(
      this.config.get<string>('PROJECT_REMINDER_INTERVAL_SECONDS') ?? 3600,
    );
    if (Number.isFinite(intervalSeconds) && intervalSeconds > 0) {
      this.timer = setInterval(() => {
        void this.dispatchDueRemindersSafely();
      }, intervalSeconds * 1000);
      this.timer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async dispatchDueRemindersSafely(): Promise<void> {
    try {
      await this.dispatchDueReminders();
    } catch (err) {
      this.logger.error(
        `Failed to dispatch project reminders: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async dispatchDueReminders(externalClient?: PoolClient): Promise<number> {
    if (!externalClient && this.transactions) {
      const counts = await this.transactions.forEachOrganization((organizationId) =>
        this.transactions!.withOrganization(organizationId, (client) => this.dispatchOnClient(client)),
      );
      return counts.reduce((sum, count) => sum + count, 0);
    }
    const client = externalClient ?? (await this.pool.connect());
    const shouldRelease = !externalClient;
    try {
      return await this.dispatchOnClient(client);
    } finally {
      if (shouldRelease) client.release();
    }
  }

  private async dispatchOnClient(client: PoolClient): Promise<number> {
      const { rows: settings } = await client.query<{ timezone: string }>(
        `SELECT timezone FROM company_settings WHERE ${organizationPredicate()}`,
      );
      const timezone = settings[0]?.timezone ?? 'Europe/Berlin';

      // 2. Find active projects where reminder_date <= current local date
      const { rows: projects } = await client.query<DueProjectReminder>(
        `SELECT id, name, code, reminder_date::text AS reminder_date
         FROM projects
         WHERE status = 'active'
           AND deleted_at IS NULL
           AND reminder_date IS NOT NULL
           AND reminder_date <= (now() AT TIME ZONE $1)::date`,
        [timezone],
      );

      if (projects.length === 0) return 0;

      // 3. Find active managers and owners
      const { rows: recipients } = await client.query<ManagerRecipient>(
        `SELECT id FROM users
         WHERE role IN ('owner', 'manager')
           AND status = 'active'
           AND deleted_at IS NULL`,
      );

      if (recipients.length === 0) return 0;

      let dispatched = 0;
      for (const project of projects) {
        for (const recipient of recipients) {
          const notification = await this.notifications.createNotification(client, {
            userId: recipient.id,
            type: 'project_reminder',
            title: `Project Reminder: ${project.name}`,
            body: `Project "${project.name}" (${project.code}) reminder date was reached.`,
            data: {
              projectId: project.id,
              projectCode: project.code,
              reminderDate: project.reminder_date,
            },
            dedupeKey: `project_reminder:${project.id}:${project.reminder_date}`,
          });

          if (notification) {
            dispatched++;
          }
        }
      }

      if (dispatched > 0) {
        this.logger.log(
          `Dispatched ${dispatched} reminder notification(s) for ${projects.length} project(s)`,
        );
      }

      return dispatched;
  }
}
