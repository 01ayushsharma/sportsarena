import { getMessages, reportError } from '@arena/shared';
import { useFonts } from 'expo-font';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { LoadingScreen, PrimaryButton, Screen, Subtitle, Title } from '@/components/ui';
import { env } from '@/lib/env';
import { fontAssets } from '@/lib/fonts';
import { LocaleProvider } from '@/lib/locale';
import { usePushRegistration } from '@/lib/push';
import { SessionProvider, useSession } from '@/lib/session';

void SplashScreen.preventAutoHideAsync();

/** Crash screen for any route; the error is reported to Sentry when a DSN is configured. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    void reportError(env.sentryDsn, error, { platform: 'mobile' });
  }, [error]);
  const [hi, en] = [getMessages('hi'), getMessages('en')];
  return (
    <LocaleProvider>
      <Screen>
        <Title>{hi.common.errorTitle}</Title>
        <Subtitle>{en.common.errorTitle}</Subtitle>
        <PrimaryButton title={`${hi.common.tryAgain} / ${en.common.tryAgain}`} onPress={retry} />
      </Screen>
    </LocaleProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  // On a font error, continue with system fonts rather than blocking the app.
  if (!ready) return null;

  return (
    <LocaleProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </SessionProvider>
    </LocaleProvider>
  );
}

function RootNavigator() {
  const { isLoading, session, profile } = useSession();
  usePushRegistration(profile?.fullName ? profile.userId : undefined);
  if (isLoading) return <LoadingScreen />;

  const signedIn = session !== null;
  const hasName = Boolean(profile?.fullName);

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !hasName}>
        <Stack.Screen name="complete-profile" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && hasName}>
        <Stack.Screen name="index" />
        <Stack.Screen name="book" />
        <Stack.Screen name="checkout/[id]" />
        <Stack.Screen name="bookings" />
        <Stack.Screen name="membership" />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="staff" />
        <Stack.Screen name="coach" />
      </Stack.Protected>
    </Stack>
  );
}
