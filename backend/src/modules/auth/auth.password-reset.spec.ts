import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';

describe('AuthService - Password Reset Flow', () => {
  let authService: AuthService;
  let mockClient: any;
  let mockTransactions: any;
  let mockClock: any;
  let mockConfig: any;
  let mockJwt: any;
  let mockMail: { isConfigured: ReturnType<typeof vi.fn>; sendPasswordResetEmail: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };
    mockTransactions = {
      executeTransaction: vi.fn(async (fn: (client: any) => Promise<any>) => fn(mockClient)),
    };
    mockClock = {
      getTime: vi.fn(() => 1700000000000),
    };
    mockConfig = {
      get: vi.fn((key: string) => {
        if (key === 'PASSWORD_RESET_BASE_URL') return 'https://admin.example.com';
        return undefined;
      }),
      getOrThrow: vi.fn(() => 'test-secret'),
    };
    mockJwt = {
      sign: vi.fn(() => 'jwt-token'),
    };
    mockMail = {
      isConfigured: vi.fn(() => false),
      sendPasswordResetEmail: vi.fn(async () => undefined),
    };

    authService = new AuthService(
      mockJwt,
      mockConfig,
      mockClock,
      mockTransactions,
      { getPublicUrl: vi.fn() } as any,
      mockMail as any,
    );
  });

  describe('requestPasswordReset', () => {
    it('returns generic message without creating token if user is not found or inactive', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      const res = await authService.requestPasswordReset('unknown@example.com');
      expect(res.message).toBe('If an account exists with this email, instructions have been sent.');
      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockMail.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('creates secure expiring reset token and records audit log for active user', async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [{ id: 'user-123', email: 'tech@example.com', role: 'technician', status: 'active', organization_id: 'org-1' }],
        })
        .mockResolvedValueOnce({ rows: [] }) // invalidation update
        .mockResolvedValueOnce({ rows: [] }) // insert reset token
        .mockResolvedValueOnce({ rows: [] }); // audit log

      const res = await authService.requestPasswordReset('tech@example.com');
      expect(res.message).toBe('If an account exists with this email, instructions have been sent.');
      expect(res.resetToken).toBeDefined();

      // Check that existing tokens were invalidated
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE password_resets SET used_at = now()'),
        ['user-123'],
      );

      // Check that new token was inserted with purpose 'password_reset'
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO password_resets'),
        expect.arrayContaining(['user-123', expect.any(String)]),
      );
    });

    it('sends reset email and omits resetToken when SMTP is configured', async () => {
      mockMail.isConfigured.mockReturnValue(true);
      mockClient.query
        .mockResolvedValueOnce({
          rows: [{ id: 'user-123', email: 'tech@example.com', role: 'technician', status: 'active', organization_id: 'org-1' }],
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const res = await authService.requestPasswordReset('tech@example.com');
      expect(res.resetToken).toBeUndefined();
      expect(mockMail.sendPasswordResetEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'tech@example.com',
          expiresInMinutes: 60,
          resetUrl: expect.stringMatching(
            /^https:\/\/admin\.example\.com\/en\/auth\/reset-password\?token=/,
          ),
        }),
      );
    });
  });

  describe('confirmPasswordReset', () => {
    it('throws BadRequestException if password is shorter than 12 characters', async () => {
      await expect(
        authService.confirmPasswordReset('some-token', 'short'),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException if token is invalid or not found', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        authService.confirmPasswordReset('invalid-token', 'Password123456!'),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException with AUTH_RESET_TOKEN_REUSED if token was already used', async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'reset-1',
              user_id: 'user-123',
              expires_at: new Date(1700000000000 + 3600000),
              used_at: new Date(1700000000000 - 1000),
              role: 'technician',
              status: 'active',
              organization_id: 'org-1',
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }); // audit log

      await expect(
        authService.confirmPasswordReset('used-token', 'Password123456!'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_RESET_TOKEN_REUSED' }),
      });
    });

    it('throws BadRequestException with AUTH_RESET_TOKEN_EXPIRED if token has expired', async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'reset-1',
              user_id: 'user-123',
              expires_at: new Date(1700000000000 - 10000), // in the past
              used_at: null,
              role: 'technician',
              status: 'active',
              organization_id: 'org-1',
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }); // update token used_at

      await expect(
        authService.confirmPasswordReset('expired-token', 'Password123456!'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'AUTH_RESET_TOKEN_EXPIRED' }),
      });
    });

    it('successfully resets password, marks token used, and revokes all refresh tokens', async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'reset-1',
              user_id: 'user-123',
              expires_at: new Date(1700000000000 + 3600000),
              used_at: null,
              role: 'technician',
              status: 'active',
              organization_id: 'org-1',
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }) // update user password_hash
        .mockResolvedValueOnce({ rows: [] }) // mark token used
        .mockResolvedValueOnce({ rows: [] }) // revoke refresh tokens
        .mockResolvedValueOnce({ rows: [] }); // audit log

      await authService.confirmPasswordReset('valid-token', 'BrandNewSecurePassword123!');

      // User password hash updated
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE users SET password_hash = $2'),
        expect.arrayContaining(['user-123']),
      );

      // Token marked used
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE password_resets SET used_at = now() WHERE id = $1'),
        ['reset-1'],
      );

      // Refresh tokens revoked
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE refresh_tokens SET revoked_at'),
        ['user-123'],
      );
    });
  });
});
