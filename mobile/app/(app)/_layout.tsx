import { Redirect, Stack, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { AppLockGate } from '@/components/app-lock-gate';
import { ArchivedWorkspace } from '@/components/archived-workspace';
import { CopilotTourProvider } from '@/components/copilot-tour';
import { CopilotWidget } from '@/components/copilot-widget';
import { isPhoneVerified, useAuthStore } from '@/lib/auth-store';
import { updateAllOsWidgets } from '@/lib/os-widget-updates';
import { useSurface } from '@/lib/surface';
import { useTheme } from '@/lib/theme';

export default function AppLayout() {
  const session = useAuthStore((s) => s.session);
  const archived = useAuthStore(
    (s) => s.profile?.account_status === 'archived'
  );
  const surface = useSurface((s) => s.surface);
  const pathname = usePathname();
  const { colors, fonts: f } = useTheme();

  // Home-screen widgets otherwise wait up to 30 minutes for the next
  // periodic update — push fresh data every time the Engine opens.
  useEffect(() => {
    if (session) void updateAllOsWidgets();
  }, [session]);

  if (!session) {
    return <Redirect href="/(auth)/login" />;
  }

  // This device signed in as a property owner — the staff Engine is not
  // its surface; the Den shell owns the session.
  if (surface === 'den') {
    return <Redirect href="/(den)/den" />;
  }

  // Same gate as the web dashboard (migration 137): staff must have an
  // OTP-verified WhatsApp number before using the Engine.
  if (!isPhoneVerified(session) && pathname !== '/verify-phone') {
    return <Redirect href="/(app)/verify-phone" />;
  }

  if (archived) return <ArchivedWorkspace />;

  return (
    <CopilotTourProvider>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={{
            headerShown: false,
            headerTitleStyle: { fontFamily: f.bold, color: colors.text },
            // Solid underlay matching the aurora base — native headers
            // can't take a translucent fill without layout surprises.
            headerStyle: { backgroundColor: colors.background },
            headerTintColor: colors.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: 'transparent' },
            animation: 'slide_from_right',
            gestureEnabled: true,
            fullScreenGestureEnabled: true,
          }}
        >
          {/* Screens register themselves; each file owns its title and
          headerRight via its own <Stack.Screen options>. The shared
          header look lives in screenOptions above. */}
          <Stack.Screen name="(tabs)" options={{ title: 'Back' }} />
          <Stack.Screen name="verify-phone" />
        </Stack>
        <CopilotWidget />
        <AppLockGate />
      </View>
    </CopilotTourProvider>
  );
}
