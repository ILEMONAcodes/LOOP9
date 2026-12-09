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
  active: { dot: '#10B981', text: '#065F46', key: 'profile.statuses.active' },
  invited: { dot: '#3B82F6', text: '#1E40AF', key: 'profile.statuses.invited' },
  pending_verification: { dot: '#F59E0B', text: '#92400E', key: 'profile.statuses.pendingVerification' },
  pending_approval: { dot: '#F59E0B', text: '#92400E', key: 'profile.statuses.pendingApproval' },
  deactivated: { dot: '#EF4444', text: '#7F1D1D', key: 'profile.statuses.deactivated' },
};

export type WorkState = 'idle' | 'working' | 'driving' | 'break' | 'stopped';

export const WORK_STATUS_PILL: Record<WorkState, { dot: string; text: string; bg: string; key: string }> = {
  working: { dot: '#10B981', text: '#065F46', bg: '#D1FAE5', key: 'start.state.working' },
  driving: { dot: '#3B66F5', text: '#1E40AF', bg: '#DBEAFE', key: 'start.state.driving' },
  break: { dot: '#F59E0B', text: '#92400E', bg: '#FEF3C7', key: 'start.state.break' },
  stopped: { dot: '#94A3B8', text: '#475569', bg: '#F1F5F9', key: 'start.state.stopped' },
  idle: { dot: '#94A3B8', text: '#475569', bg: '#F1F5F9', key: 'start.state.idle' },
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
    return { ...p, bg: '#F1F5F9' };
  }
  const stateKey = (workState && workState in WORK_STATUS_PILL) ? (workState as WorkState) : 'idle';
  return WORK_STATUS_PILL[stateKey];
}
