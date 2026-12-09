import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { LeaveController } from './leave.controller.js';
import { UserBalancesController } from './user-balances.controller.js';
import { LeaveService } from './leave.service.js';

@Module({
  imports: [MediaModule],
  controllers: [LeaveController, UserBalancesController],
  providers: [LeaveService],
  exports: [LeaveService],
})
export class LeaveModule {}
