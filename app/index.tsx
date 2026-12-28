import { useCallback, useEffect, useState } from 'react';
import { Redirect } from 'expo-router';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { APP_NAME } from '@/lib/business'
import { cachedRole, rememberRole } from '@/lib/roleCache'
import { isWebStaffOnly } from '@/lib/staffAccount'

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const STARTUP_TIMEOUT_MS = 10000;
const TIMEOUT_MESSAGE = 'STARTUP_TIMEOUT';

// Where a signed-in user belongs. This must match the redirect in login.tsx:
// the tabs layout has no index route, so sending everyone to /(tabs) would
// drop technicians onto the first (customer) tab.
type Destination = '/login' | '/technician' | '/collect' | '/(tabs)/customer' | '/staff';

export default function Index() {
  const [checking, setChecking] = useState(true);
  const [destination, setDestination] = useState<Destination>('/login');
  const [error, setError] = useState<string | null>(null);

  const checkSession = useCallback(() => {
    let cancelled = false;

    setChecking(true);
    setError(null);

    withTimeout(
      (async (): Promise<Destination> => {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;

        if (!user) return '/login';

        const { data: profile, error: profileError } = await withTimeout(
          Promise.resolve(supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()),
          6000,
          TIMEOUT_MESSAGE,
        ).catch((err) => ({ data: null, error: err }));

        if (profileError) {
          // No signal: already signed in on this phone, so open the screens for the
          // role remembered from the last online check (collectors work offline).
          const remembered = await cachedRole(user.id);
          if (remembered === 'technician') return '/technician';
          if (remembered === 'collector') return '/collect';
          if (remembered === 'customer') return '/(tabs)/customer';
          // Surface network failures to the retry screen below.
          throw profileError;
        }
        await rememberRole(user.id, profile?.role);

        if (profile?.role === 'technician') return '/technician';
        if (profile?.role === 'collector') return '/collect';
        // Admin, accounting, inventory and stockman accounts work on the website.
        if (await isWebStaffOnly(user.id, profile?.role)) return '/staff';
        if (profile?.role === 'customer') return '/(tabs)/customer';

        // Signed in, but the account has no usable profile or role. Sign out of
        // this phone only, so the user is not stuck with a session that cannot be used.
        await supabase.auth.signOut({ scope: 'local' });
        return '/login';
      })(),
      STARTUP_TIMEOUT_MS,
      TIMEOUT_MESSAGE,
    )
      .then((next) => {
        if (cancelled) return;
        setDestination(next);
        setChecking(false);
      })
      .catch((err: any) => {
        if (cancelled) return;

        console.error('Index session check error:', err);

        const isTimeout = err?.message === TIMEOUT_MESSAGE;

        setError(
          isTimeout
            ? 'This is taking longer than expected. Please check your internet connection and try again.'
            : `A connection to the internet is required to use ${APP_NAME}. Please check your connection and try again.`,
        );
        setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const cleanup = checkSession();
    return cleanup;
  }, [checkSession]);

  // The root _layout.tsx already shows the splash screen while it
  // does its own session check, so this screen renders nothing
  // while briefly re-checking — there's no visible flash.
  if (checking) {
    return null;
  }

  if (error) {
    return (
      <View style={styles.container}>
        <View style={styles.errorIconWrap}>
          <Ionicons
            name="cloud-offline-outline"
            size={40}
            color="#FB7185"
          />
        </View>

        <Text style={styles.title}>
          Connection Required
        </Text>

        <Text style={styles.message}>
          {error}
        </Text>

        <Pressable
          onPress={checkSession}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons
            name="refresh"
            size={17}
            color="#001018"
          />
          <Text style={styles.buttonText}>
            Try Again
          </Text>
        </Pressable>
      </View>
    );
  }

  return <Redirect href={destination} />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#050B14',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },

  errorIconWrap: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#2B101A',
    borderWidth: 1,
    borderColor: '#5E1F31',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },

  title: {
    color: '#EAF7FF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 10,
    textAlign: 'center',
  },

  message: {
    color: '#8195A8',
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 320,
    marginBottom: 28,
  },

  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    paddingHorizontal: 22,
    borderRadius: 14,
    backgroundColor: '#22D3EE',
  },

  buttonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },

  buttonText: {
    color: '#001018',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
});