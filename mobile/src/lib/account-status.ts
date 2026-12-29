/**
 * Mirror of the backend `users.status` domain (plan.md §3 contract, admin
 * STATUS_TONE): translation key + dot/text colors per account status. Profile
 * screens previously hardcoded an "Active" pill regardless of the real value
 * from GET /auth/me.
 */
export type AccountStatus =
  | 'active'
  | 'invited'
  | 'pending_verification'
  | 'pending_approval'
  | 'deactivated';

export const ACCOUNT_STATUS_PILL: Record<AccountStatus, { dot: string; text: string; key: string }> = {
  active: { dot: '#0E7C4A', text: '#0A5C37', key: 'profile.statuses.active' },
  invited: { dot: '#8ECFE8', text: '#1D6F9F', key: 'profile.statuses.invited' },
  pending_verification: { dot: '#E9B44C', text: '#8A5A10', key: 'profile.statuses.pendingVerification' },
  pending_approval: { dot: '#E9B44C', text: '#8A5A10', key: 'profile.statuses.pendingApproval' },
  deactivated: { dot: '#C93B3B', text: '#7A2626', key: 'profile.statuses.deactivated' },
};

export type WorkState = 'idle' | 'working' | 'driving' | 'break' | 'stopped';

export const WORK_STATUS_PILL: Record<WorkState, { dot: string; text: string; bg: string; key: string }> = {
  working: { dot: '#0E7C4A', text: '#0A5C37', bg: '#DCF0E4', key: 'start.state.working' },
  driving: { dot: '#8ECFE8', text: '#1D6F9F', bg: '#E3F2F9', key: 'start.state.driving' },
  break: { dot: '#E9B44C', text: '#8A5A10', bg: '#FDF0D3', key: 'start.state.break' },
  stopped: { dot: '#0D2438', text: '#0D2438', bg: '#F3E8D5', key: 'start.state.stopped' },
  idle: { dot: '#0D2438', text: '#0D2438', bg: '#F3E8D5', key: 'start.state.idle' },
};

/** Falls back to the former hardcoded look when /auth/me carries no status. */
export function accountStatusPill(status?: string) {
  return (status && ACCOUNT_STATUS_PILL[status as AccountStatus]) || ACCOUNT_STATUS_PILL.active;
}

/**
 * Live employee status pill: if the user account is not active (e.g. pending, deactivated),
 * surfaces the account status; otherwise dynamically reflects their real-time shift / clock-in state.
 */
export function employeeStatusPill(workState?: string | null, accountStatus?: string | null) {
  if (accountStatus && accountStatus !== 'active') {
    const p = ACCOUNT_STATUS_PILL[accountStatus as AccountStatus] || ACCOUNT_STATUS_PILL.active;
    return { ...p, bg: '#FAF3E7' };
  }
  const stateKey = (workState && workState in WORK_STATUS_PILL) ? (workState as WorkState) : 'idle';
  return WORK_STATUS_PILL[stateKey];
}
