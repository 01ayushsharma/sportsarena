import Constants from 'expo-constants';
import {
  AndroidImportance,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';

setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Asks once for permission and registers this device's Expo push token for the signed-in user.
 * Needs an EAS project id (set by the owner when creating the store builds); skipped otherwise.
 */
export function usePushRegistration(userId: string | undefined) {
  useEffect(() => {
    if (!userId || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    if (!projectId) return;
    let active = true;
    (async () => {
      if (Platform.OS === 'android') {
        await setNotificationChannelAsync('default', {
          name: 'Sports Arena',
          importance: AndroidImportance.DEFAULT,
        });
      }
      const current = await getPermissionsAsync();
      const granted = current.granted || (await requestPermissionsAsync()).granted;
      if (!granted || !active) return;
      const { data: token } = await getExpoPushTokenAsync({ projectId });
      if (!active) return;
      await supabase.rpc('register_push_token', { _token: token, _platform: Platform.OS });
    })().catch(() => {
      // Push is optional: WhatsApp/SMS still reach the user.
    });
    return () => {
      active = false;
    };
  }, [userId]);
}
