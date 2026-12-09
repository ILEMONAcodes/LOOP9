export type UserRole = 'owner' | 'manager' | 'technician';

export interface AuthenticatedUser {
  sub: string;
  role: UserRole;
  sid: string;
  org: string;
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}
