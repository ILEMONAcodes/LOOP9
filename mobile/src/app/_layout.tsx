import { useEffect } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import { Stack } from "expo-router";
import { 
  useFonts, 
  Poppins_400Regular, 
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
  Poppins_800ExtraBold,
  Poppins_900Black
} from '@expo-google-fonts/poppins';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { LocalizationProvider } from '../localization';
import { AuthProvider } from '../context/AuthContext';
import { AuthGate } from '../components/AuthGate';
import { useDeepLinkHandler } from '../lib/use-deep-link';

SplashScreen.preventAutoHideAsync();

function DeepLinkListener({ children }: { children: React.ReactNode }) {
  useDeepLinkHandler();
  return <>{children}</>;
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
    Poppins_800ExtraBold,
    Poppins_900Black,
  });

  useEffect(() => {
    if (loaded || error) {
      SplashScreen.hideAsync();
    }
  }, [loaded, error]);

  if (!loaded && !error) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <LocalizationProvider>
          <AuthProvider>
            <AuthGate>
              <DeepLinkListener>
                <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#081A2A' } }}>
                  <Stack.Screen name="index" />
                  <Stack.Screen name="tabs" />
                  <Stack.Screen name="pages/chat-detail" />
                  <Stack.Screen name="pages/profile-detail" />
                  <Stack.Screen name="pages/vacation" />
                  <Stack.Screen name="pages/sick-days" />
                  <Stack.Screen name="pages/leave" />
                  <Stack.Screen name="pages/history" />
                  <Stack.Screen name="pages/change-password" />
                  <Stack.Screen name="pages/documents" />
                  <Stack.Screen name="pages/receipts" />
                  <Stack.Screen name="auth/login" />
                  <Stack.Screen name="auth/register" />

                  <Stack.Screen
                    name="legal/terms"
                    options={{
                      presentation: 'transparentModal',
                      animation: 'fade',
                    }}
                  />
                  <Stack.Screen
                    name="legal/privacy"
                    options={{
                      presentation: 'transparentModal',
                      animation: 'fade',
                    }}
                  />
                </Stack>
              </DeepLinkListener>
            </AuthGate>
          </AuthProvider>
      </LocalizationProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

