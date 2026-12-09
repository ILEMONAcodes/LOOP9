import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Patch,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  Param,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { VerifyPhoneDto } from './dto/verify-phone.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { PasswordResetRequestDto } from './dto/password-reset-request.dto.js';
import { PasswordResetConfirmDto } from './dto/password-reset-confirm.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import type { AuthenticatedUser, LoginResult } from './auth.types.js';

type RegistrationAvatar = { buffer: Buffer; mimetype: string; size: number };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.getMe(user.sub);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: {
      firstName?: string;
      lastName?: string;
      phone?: string | null;
      address?: string | null;
      locale?: string;
      driverLicense?: boolean | null;
      avatarId?: string | null;
      bankIban?: string | null;
      bankBic?: string | null;
      bankAccountHolder?: string | null;
    },
  ) {
    return this.auth.updateMe(user.sub, dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto) {
    return this.auth.login({ email: dto.email, phone: dto.phone }, dto.password);
  }

  @Get('project-code/:code')
  getProjectByCode(@Param('code') code: string) {
    return this.auth.getProjectByCode(code);
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('avatar', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_request, file, callback) => {
        callback(null, ['image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(file.mimetype));
      },
    }),
  )
  register(@Body() dto: RegisterDto, @UploadedFile() avatar?: RegistrationAvatar) {
    return this.auth.register(dto, avatar);
  }

  @Post('verify-phone')
  @HttpCode(HttpStatus.OK)
  verifyPhone(@Body() dto: VerifyPhoneDto) {
    return this.auth.verifyPhone(dto.phone, dto.code);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refreshToken(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body() dto: RefreshTokenDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @Post('password/change')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<LoginResult> {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
  }

  @Post('password/reset-request')
  @HttpCode(HttpStatus.OK)
  async resetRequest(@Body() dto: PasswordResetRequestDto): Promise<{ message: string; resetToken?: string }> {
    return this.auth.requestPasswordReset(dto.email);
  }

  @Post('password/reset-confirm')
  @HttpCode(HttpStatus.OK)
  async resetConfirm(@Body() dto: PasswordResetConfirmDto): Promise<{ message: string }> {
    await this.auth.confirmPasswordReset(dto.token, dto.newPassword);
    return { message: 'Password reset successfully.' };
  }
}
