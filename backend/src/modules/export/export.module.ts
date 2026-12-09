import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { MediaModule } from '../media/media.module.js';
import { R2StorageService } from '../media/r2-storage.service.js';
import { ExportController } from './export.controller.js';
import { ExportService } from './export.service.js';
import { ExportSourceService } from './export-source.service.js';
import { ExportWorker } from './export.worker.js';
import { EXPORTS_STORAGE } from './storage-token.js';

@Module({
  imports: [AuthModule, ActivityModule, MediaModule],
  controllers: [ExportController],
  providers: [
    { provide: EXPORTS_STORAGE, useExisting: R2StorageService },
    ExportSourceService,
    ExportService,
    ExportWorker,
  ],
  exports: [ExportService],
})
export class ExportModule {}
