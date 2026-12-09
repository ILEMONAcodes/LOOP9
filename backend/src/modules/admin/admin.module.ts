import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { ChatModule } from '../chat/chat.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService, USER_DIRECTORY } from './admin.service.js';

@Module({
  imports: [AuthModule, MediaModule, ActivityModule, ChatModule],
  controllers: [AdminController],
  providers: [AdminService, { provide: USER_DIRECTORY, useExisting: AdminService }],
  exports: [AdminService, USER_DIRECTORY],
})
export class AdminModule {}
