import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JWK, type JWTPayload } from 'jose';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function randomUrlToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export async function verifyOidcJwt(
  token: string,
  keys: JWK[],
  options: { issuer: string; audience: string | string[]; requiredClaims: string[] },
): Promise<JWTPayload> {
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== 'RS256' || !header.kid) {
      throw new Error('Unexpected signing algorithm or missing key id.');
    }
    const { payload } = await jwtVerify(token, createLocalJWKSet({ keys }), {
      issuer: options.issuer,
      audience: options.audience,
      algorithms: ['RS256'],
      clockTolerance: 60,
      requiredClaims: options.requiredClaims,
    });
    return payload;
  } catch (error) {
    if (error instanceof UnauthorizedException) throw error;
    const message = error instanceof Error ? error.message : 'OIDC token validation failed';
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: message.slice(0, 300),
    });
  }
}
