import { Controller, Get, UseGuards } from '@nestjs/common';
import { AppService } from './app.service.js';
import { AuthService } from './modules/auth/auth.service.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from './modules/auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from './modules/auth/auth.types.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.sub);
  }
}

