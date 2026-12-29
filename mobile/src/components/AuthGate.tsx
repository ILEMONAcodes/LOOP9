import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Redirect, usePathname } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { LoopMark } from './LoopMark';

const AUTH_ROUTES = ['/auth/login', '/auth/register', '/auth/forgot-password', '/auth/reset-password'];
const LEGAL_ROUTES = ['/legal/terms', '/legal/privacy'];

/**
 * Route protection (plan.md R11 / reports.md): unauthenticated users never see
 * app content; authenticated users skip the auth screens.
 *
 * Also status-aware (plan.md §3 T3): a session whose account is no longer
 * `active` (deactivated / pending again) is logged out immediately instead of
 * surviving on a still-valid access token for up to its TTL.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { loading, authenticated, me, logout } = useAuth();
  const pathname = usePathname();

  const statusBlocked = authenticated && typeof me?.status === 'string' && me.status !== 'active';

  useEffect(() => {
    if (statusBlocked) void logout();
  }, [statusBlocked, logout]);

  if (loading) {
    return (
      <View style={styles.center}>
        <LoopMark size={72} reversed />
        <ActivityIndicator size="large" color="#E85D26" style={{ marginTop: 28 }} />
      </View>
    );
  }

  const isLegalRoute = LEGAL_ROUTES.some((r) => pathname.startsWith(r));
  if (isLegalRoute) {
    return <>{children}</>;
  }

  const onAuthRoute = AUTH_ROUTES.some((r) => pathname.startsWith(r));
  const onDebugHome = pathname === '/';

  // Blocked status behaves exactly like an expired session: auth screens only.
  if (statusBlocked) {
    return <Redirect href="/auth/login" />;
  }

  if (!authenticated && (onDebugHome || !onAuthRoute)) {
    return <Redirect href="/auth/login" />;
  }

  if (authenticated && (onAuthRoute || onDebugHome)) {
    return <Redirect href="/tabs/start" />;
  }

  return <>{children}</>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#081A2A' },
});
