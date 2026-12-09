import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { MediaModule } from '../media/media.module.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({ imports: [DatabaseModule, MediaModule], controllers: [DocumentsController], providers: [DocumentsService] })
export class DocumentsModule {}
