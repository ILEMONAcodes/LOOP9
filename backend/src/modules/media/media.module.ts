import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { R2StorageService } from './r2-storage.service.js';
import { MediaService } from './media.service.js';
import { MediaController } from './media.controller.js';
@Module({
  imports: [DatabaseModule],
  controllers: [MediaController],
  providers: [R2StorageService, MediaService],
  exports: [R2StorageService, MediaService],
})
export class MediaModule {}
