import { ActivityIndicator, StyleSheet, View } from 'react-native';

/**
 * Entry route. The AuthGate (see src/components/AuthGate.tsx) redirects to
 * /auth/login when signed out and to /tabs/start when signed in.
 */
export default function Index() {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#4269E1" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F6F7FB',
  },
});
