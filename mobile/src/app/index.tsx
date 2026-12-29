import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { LoopLockup } from '../components/LoopMark';
import { colors } from '../theme';

/**
 * Entry route. The AuthGate (see src/components/AuthGate.tsx) redirects to
 * /auth/login when signed out and to /tabs/start when signed in.
 */
export default function Index() {
  return (
    <View style={styles.container}>
      <LoopLockup width={210} />
      <ActivityIndicator size="large" color={colors.orange} style={styles.spinner} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.navyDeep,
  },
  spinner: {
    marginTop: 36,
  },
});
