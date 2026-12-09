import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsNotEmpty, IsString } from 'class-validator';
import { OidcService } from './oidc.service.js';
import { sha256Hex } from './oidc.tokens.js';

class OidcExchangeDto {
  @IsString()
  @IsNotEmpty()
  code!: string;
}

const STATE_COOKIE_PATH = '/api/v1/auth/oidc/callback';

function stateCookieName(state: string): string {
  return `oidc_state_${sha256Hex(state).slice(0, 24)}`;
}

function singleQuery(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length > 1) {
      throw new BadRequestException({
        code: 'OIDC_LAUNCH_INVALID',
        message: 'Duplicate OIDC launch parameter.',
      });
    }
    return typeof value[0] === 'string' ? value[0].trim() : '';
  }
  return typeof value === 'string' ? value.trim() : '';
}

function cookieOptions() {
  return {
    maxAge: 5 * 60 * 1000,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: STATE_COOKIE_PATH,
  };
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function clearStateCookie(res: Response, state: string | null | undefined): void {
  if (!state) return;
  res.clearCookie(stateCookieName(state), cookieOptions());
}

function failureMessage(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'string') return body.slice(0, 300);
    if (body && typeof body === 'object' && 'message' in body) {
      const message = (body as { message: unknown }).message;
      if (typeof message === 'string') return message.slice(0, 300);
    }
  }
  return 'Could not start OIDC login.';
}

function logoutTokenFromBody(body: unknown): string {
  if (typeof body === 'string') {
    const values = new URLSearchParams(body).getAll('logout_token');
    if (values.length === 1 && values[0]) return values[0];
  }
  if (body && typeof body === 'object' && 'logout_token' in body) {
    const value = (body as { logout_token: unknown }).logout_token;
    if (typeof value === 'string' && value) return value;
    if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string' && value[0]) return value[0];
  }
  throw new BadRequestException({
    code: 'OIDC_LOGOUT_TOKEN_INVALID',
    message: 'Expected exactly one logout_token form field.',
  });
}

@Controller('auth')
export class OidcController {
  constructor(private readonly oidc: OidcService) {}

  @Get('oidc/login')
  async login(@Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      const started = await this.oidc.startLogin({
        organizationId: singleQuery(req.query.organization_id),
        bundleId: singleQuery(req.query.bundle_id),
        clientId: singleQuery(req.query.client_id),
        returnTo: singleQuery(req.query.return_to) || undefined,
      });
      res.cookie(stateCookieName(started.state), started.state, cookieOptions());
      res.redirect(302, started.authorizationUrl);
    } catch (error) {
      res.redirect(302, this.oidc.adminErrorLocation(failureMessage(error)));
    }
  }

  @Get('oidc/callback')
  async callback(@Req() req: Request, @Res() res: Response): Promise<void> {
    const state = singleQuery(req.query.state);
    try {
      const result = await this.oidc.completeCallback({
        code: singleQuery(req.query.code) || undefined,
        state: state || undefined,
        error: singleQuery(req.query.error) || undefined,
        errorDescription: singleQuery(req.query.error_description) || undefined,
        stateCookie: state ? readCookie(req, stateCookieName(state)) : undefined,
      });
      clearStateCookie(res, result.state);
      res.redirect(302, result.location);
    } catch (error) {
      clearStateCookie(res, state);
      res.redirect(302, this.oidc.adminErrorLocation(failureMessage(error)));
    }
  }

  @Post('oidc/exchange')
  @HttpCode(HttpStatus.OK)
  exchange(@Body() dto: OidcExchangeDto) {
    return this.oidc.exchange(dto.code);
  }

  @Post('oidc/backchannel-logout')
  @HttpCode(HttpStatus.OK)
  async backchannel(@Req() req: Request) {
    await this.oidc.backchannelLogout(logoutTokenFromBody(req.body));
    return { detail: 'Backchannel logout event processed.' };
  }
}
