import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { LoginResult } from './auth.types.js';

describe('Auth endpoints (HTTP wiring)', () => {
  let app: NestFastifyApplication;
  const result: LoginResult = {
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token-value-long-enough-123456',
    tokenType: 'Bearer',
    expiresIn: 900,
  };
  const authService = {
    login: vi.fn().mockResolvedValue(result),
    refreshToken: vi.fn().mockResolvedValue(result),
    logout: vi.fn().mockResolvedValue(undefined),
    changePassword: vi.fn().mockResolvedValue(result),
    register: vi.fn().mockResolvedValue({ phoneMasked: '+49*****56', message: 'ok' }),
    verifyPhone: vi.fn().mockResolvedValue({ message: 'ok', status: 'pending_approval' }),
    requestPasswordReset: vi.fn().mockResolvedValue({ message: 'Sent' }),
    confirmPasswordReset: vi.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => app.close());

  it('accepts login and returns the issued token response', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'owner@example.test', password: 'test-password' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(authService.login).toHaveBeenCalledWith(
      { email: 'owner@example.test', phone: undefined },
      'test-password',
    );
  });

  it('wires phone login through to the service', async () => {
    authService.login.mockClear();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { phone: '+49170123456', password: 'test-password' },
    });
    expect(response.statusCode).toBe(200);
    expect(authService.login).toHaveBeenCalledWith(
      { email: undefined, phone: '+49170123456' },
      'test-password',
    );
  });

  it('wires register as a 201 with masked phone, no tokens', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        phone: '+49170123456',
        password: 'a-super-secure-pass',
        firstName: 'Ada',
        lastName: 'Tech',
        acceptedTerms: true,
      },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toEqual({ phoneMasked: '+49*****56', message: 'ok' });
    expect(Object.keys(body)).not.toContain('accessToken');
    expect(Object.keys(body)).not.toContain('refreshToken');
  });

  it('wires verify-phone as a 200 that returns an approval status (no tokens)', async () => {
    const { verifyPhone } = authService;
    verifyPhone.mockClear();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verify-phone',
      payload: { phone: '+49170123456', code: '123456' },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('pending_approval');
    expect(Object.keys(body)).not.toContain('accessToken');
    expect(verifyPhone).toHaveBeenCalledWith('+49170123456', '123456');
  });

  it('rotates refresh through the refresh endpoint', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: result.refreshToken },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(authService.refreshToken).toHaveBeenCalledWith(result.refreshToken);
  });

  it('revokes a refresh family through logout', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: { refreshToken: result.refreshToken },
    });
    expect(response.statusCode).toBe(204);
    expect(authService.logout).toHaveBeenCalledWith(result.refreshToken);
  });

  it('handles change-password endpoint and returns new token pair', async () => {
    authService.changePassword.mockClear();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password/change',
      payload: { currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(authService.changePassword).toHaveBeenCalledWith(
      undefined,
      'OldPassword123!',
      'NewPassword123!',
    );
  });

  it('rejects malformed login input before calling the service', async () => {
    authService.login.mockClear();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'not-an-email', password: 'test-password', unknown: true },
    });
    expect(response.statusCode).toBe(400);
    expect(authService.login).not.toHaveBeenCalled();
  });

  it('handles reset-request endpoint', async () => {
    authService.requestPasswordReset.mockClear();
    authService.requestPasswordReset.mockResolvedValueOnce({ message: 'Sent' });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password/reset-request',
      payload: { email: 'tech@example.com' },
    });
    expect(response.statusCode).toBe(200);
    expect(authService.requestPasswordReset).toHaveBeenCalledWith('tech@example.com');
  });

  it('rejects reset-confirm with invalid password length', async () => {
    authService.confirmPasswordReset.mockClear();
    authService.confirmPasswordReset.mockResolvedValueOnce(undefined);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password/reset-confirm',
      payload: { token: 'valid-token', newPassword: 'short' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('accepts valid reset-confirm payload', async () => {
    authService.confirmPasswordReset.mockClear();
    authService.confirmPasswordReset.mockResolvedValueOnce(undefined);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password/reset-confirm',
      payload: { token: 'valid-token', newPassword: 'SuperValidPassword123!' },
    });
    expect(response.statusCode).toBe(200);
    expect(authService.confirmPasswordReset).toHaveBeenCalledWith(
      'valid-token',
      'SuperValidPassword123!',
    );
  });
});

