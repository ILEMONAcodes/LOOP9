import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OidcController } from './oidc.controller.js';
import { OidcService } from './oidc.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { ClockModule } from '../../common/services/clock.module.js';
import { MediaModule } from '../media/media.module.js';
import { MailModule } from '../mail/mail.module.js';

@Module({
  imports: [
    ClockModule,
    JwtModule.register({}),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    MediaModule,
    MailModule,
  ],
  controllers: [AuthController, OidcController],
  providers: [AuthService, OidcService, JwtStrategy, JwtAuthGuard, RolesGuard],
  exports: [AuthService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
