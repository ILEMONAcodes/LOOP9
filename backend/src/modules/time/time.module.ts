import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module.js';
import { GeoModule } from '../geo/geo.module.js';
import { TimeController } from './time.controller.js';
import { TimeGateway } from './time.gateway.js';
import { TimeService } from './time.service.js';
import { ClockModule } from '../../common/services/clock.module.js';
import { ProjectsModule } from '../projects/projects.module.js';

@Module({
  imports: [
    AuthModule,
    GeoModule,
    ClockModule,
    ProjectsModule,
    JwtModule.register({}),
  ],
  controllers: [TimeController],
  providers: [TimeService, TimeGateway],
  exports: [TimeService, TimeGateway],
})
export class TimeModule {}
