import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';

import { registerDevice } from './api';
import { rememberPushToken } from './phone-sign-out';
import { brand } from './theme';

function projectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId
  );
}

async function registerForPushNotifications(): Promise<void> {
  if (!Device.isDevice) return;

  // Expo Go can never deliver remote push (removed in SDK 53+) and even
  // importing expo-notifications there logs a loud module-eval error —
  // skip entirely; a development/production build registers normally.
  if (Constants.executionEnvironment === 'storeClient') return;

  // Loaded lazily: keeping the module off the top level lets a build
  // that predates it boot with push simply disabled.
  let Notifications: typeof import('expo-notifications');
  try {
    Notifications = await import('expo-notifications');
  } catch {
    return;
  }

  // Foreground notifications still surface a banner + sound rather than
  // being swallowed while the app is open.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Default',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: brand.violet,
    });
  }

  const { status: existing } = await Notifications.getPermissionsAsync();
  let status = existing;
  if (existing !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return;

  const id = projectId();
  if (!id) return;

  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId: id,
  });
  if (!token) return;

  rememberPushToken(token);
  await registerDevice(token, Platform.OS);
}

/**
 * Register this device's Expo push token with the backend once the user
 * is signed in. Runs once per sign-in, since a password reset removes the
 * registration; failures are swallowed so a denied permission or offline
 * start never blocks the app.
 */
export function usePushRegistration(enabled: boolean): void {
  const done = useRef(false);
  useEffect(() => {
    if (!enabled) done.current = false;
    if (!enabled || done.current) return;
    done.current = true;
    registerForPushNotifications().catch((err) => {
      console.warn('[push] registration failed:', err);
      done.current = false;
    });
  }, [enabled]);
}
