import { friendlyError, planErrorText } from '@/lib/errors'
import React, { useEffect, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { supabase } from '../lib/supabase';
import { isNetworkError, useConnection } from '../lib/connection';
import { attemptsMessage, checkLock, lockMessage, recordAttempt } from '../lib/lockout';
import { VerifyEmailModal } from '../components/VerifyEmailModal';
import { ForgotPasswordModal } from '../components/ForgotPasswordModal';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { APP_NAME } from '@/lib/business'
import { isWebStaffOnly } from '@/lib/staffAccount'

const COLORS = {
  background: '#020914',
  background2: '#061525',
  card: '#081827',
  cardBorder: '#15324A',
  cyan: '#22D3EE',
  cyanBright: '#67E8F9',
  cyanDark: '#0E7490',
  blue: '#2563EB',
  white: '#F8FAFC',
  text: '#E2E8F0',
  muted: '#8DA4B8',
  input: '#061321',
  inputBorder: '#18344B',
  danger: '#FB7185',
  success: '#34D399',
};

export default function LoginScreen() {
  const insets = useSafeAreaInsets()
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const [errorMessage, setErrorMessage] = useState('');
  // Set when the account exists but its email was never verified.
  const [verifyEmail, setVerifyEmail] = useState<string | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  // Set when someone signs in with the default password an admin generated.
  const [passwordPrompt, setPasswordPrompt] = useState<{ role: 'customer' | 'technician' | 'collector' } | null>(null);
  const [successMessage, setSuccessMessage] = useState('');

  const logoAnim = useRef(new Animated.Value(0)).current;
  const cardAnim = useRef(new Animated.Value(0)).current;
  const glowAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(logoAnim, {
        toValue: 1,
        friction: 7,
        tension: 45,
        useNativeDriver: true,
      }),

      Animated.spring(cardAnim, {
        toValue: 1,
        friction: 8,
        tension: 45,
        delay: 120,
        useNativeDriver: true,
      }),
    ]).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, {
          toValue: 1,
          duration: 2600,
          useNativeDriver: true,
        }),

        Animated.timing(glowAnim, {
          toValue: 0,
          duration: 2600,
          useNativeDriver: true,
        }),
      ]),
    ).start();
  }, [cardAnim, glowAnim, logoAnim]);

  const { isOnline, recheck, reportNetworkFailure } = useConnection();

  const handleLogin = async () => {
    setErrorMessage('');
    setSuccessMessage('');

    // The offline popup already covers the screen, but guard here too so a
    // sign-in can never start while the backend is unreachable.
    if (!isOnline || !(await recheck())) {
      setErrorMessage('No internet connection. Please reconnect to sign in.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      setErrorMessage('Please enter your email and password.');
      return;
    }

    if (!cleanEmail.includes('@')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    setLoading(true);

    try {
      // Too many wrong passwords recently: do not even try.
      const lock = await checkLock(cleanEmail);
      if (lock.locked) {
        setErrorMessage(lockMessage(lock.secondsLeft));
        return;
      }

      // --------------------------------------------------
      // STEP 1: AUTHENTICATE USER
      // --------------------------------------------------
      const { data: authData, error: authError } =
        await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });

      if (authError) {
        if (isNetworkError(authError)) {
          reportNetworkFailure();
          setErrorMessage('Connection lost while signing in. Please try again once you are back online.');
          return;
        }

        const authText = authError.message.toLowerCase();

        if (authText.includes('not confirmed')) {
          // Never verified: open the code popup and send a fresh code.
          setVerifyEmail(cleanEmail);
          return;
        }

        if (authText.includes('invalid login credentials')) {
          const after = await recordAttempt(cleanEmail, false);
          setErrorMessage(
            after.locked
              ? lockMessage(after.secondsLeft)
              : `Incorrect email or password. If you just created this account, you must verify your email first: use the code we sent to your email, then log in.${attemptsMessage(after.attemptsLeft)}`,
          );
          return;
        }

        setErrorMessage(friendlyError(authError, 'We could not sign you in right now. Please try again.'));
        return;
      }

      // Signed in: clear the count. If the address is locked after all (for
      // example it was locked by another device a moment ago), sign out again.
      const afterSuccess = await recordAttempt(cleanEmail, true);
      if (afterSuccess.locked) {
        await supabase.auth.signOut({ scope: 'local' });
        setErrorMessage(lockMessage(afterSuccess.secondsLeft));
        return;
      }

      const user = authData.user;

      if (!user) {
        setErrorMessage(
          'Login succeeded, but no user account was returned.',
        );
        return;
      }

      // --------------------------------------------------
      // STEP 2: GET USER ROLE FROM PROFILES TABLE
      // --------------------------------------------------
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      if (profileError) {
        console.error('Profile lookup error:', profileError);

        await supabase.auth.signOut({ scope: 'local' });

        setErrorMessage(
          'Unable to load your account role. Please try again.',
        );
        return;
      }

      // --------------------------------------------------
      // STEP 3: MAKE SURE A PROFILE EXISTS
      // --------------------------------------------------
      if (!profile) {
        await supabase.auth.signOut({ scope: 'local' });

        setErrorMessage(
          'Your account profile could not be found. Please contact support.',
        );
        return;
      }

      // --------------------------------------------------
      // STEP 4: VALIDATE ROLE
      // --------------------------------------------------
      const role = profile.role;

      // Admin, accounting, inventory and stockman accounts work on the website.
      if (await isWebStaffOnly(user.id, role)) {
        await supabase.auth.signOut({ scope: 'local' });
        setErrorMessage('This is a staff account. Sign in on the website at bizoftph.com. The app is for customers, technicians and collectors.');
        return;
      }

      if (role !== 'customer' && role !== 'technician' && role !== 'collector') {
        await supabase.auth.signOut({ scope: 'local' });

        setErrorMessage(
          'Your account does not have a valid user role.',
        );
        return;
      }

      if (role === 'customer' && user.user_metadata?.registration_pending) {
        router.replace('/signup');
        return;
      }

      // --------------------------------------------------
      // STEP 5: REDIRECT BASED ON ROLE
      // --------------------------------------------------
      // New sign-ups have no client record yet; create it so the customer can
      // apply for a plan and report issues. Ignored if the function is missing.
      if (role === 'customer') {
        const { error: clientError } = await supabase.rpc('ensure_customer_client');
        if (clientError) {
          console.warn('ensure_customer_client failed:', clientError.message);
          // The business is at its plan's customer limit: say so instead of opening an empty account.
          if (clientError.message.includes('customer_limit_reached')) {
            await supabase.auth.signOut({ scope: 'local' });
            setErrorMessage(planErrorText('customer_limit_reached_signup') ?? 'Sign-ups are closed right now.');
            return;
          }
        }
      }

      // A default password from an admin expires after 24 hours; until then
      // the person chooses: a password they are comfortable with, or the default.
      const tempInfo = user.app_metadata as
        | { must_change_password?: boolean; temp_expires_at?: string }
        | undefined;
      if (tempInfo?.must_change_password) {
        if (tempInfo.temp_expires_at && new Date(tempInfo.temp_expires_at) < new Date()) {
          await supabase.auth.signOut({ scope: 'local' });
          setErrorMessage(
            'Your default password has expired. Ask your administrator to issue a new one.',
          );
          return;
        }
        setPasswordPrompt({ role });
        return;
      }

      continueAfterLogin(role);
    } catch (error) {
      console.error('Login error:', error);

      if (isNetworkError(error)) {
        reportNetworkFailure();
        setErrorMessage('Connection lost while signing in. Please try again once you are back online.');
        return;
      }

      setErrorMessage(
        friendlyError(error, 'Something went wrong. Please try again.'),
      );
    } finally {
      setLoading(false);
    }
  };

  const continueAfterLogin = (role: 'customer' | 'technician' | 'collector') => {
    setSuccessMessage('Login successful.');

    // Small delay so the success message can briefly appear.
    setTimeout(() => {
      if (role === 'technician') {
        // Technician dashboard
        router.replace('/technician');
      } else if (role === 'collector') {
        router.replace('/collect');
      } else {
        // Customer dashboard
        router.replace('/(tabs)/customer');
      }
    }, 350);
  };

  const goToSignup = () => {
    router.push('/signup');
  };

  const cardTranslateY = cardAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [45, 0],
  });

  const logoTranslateY = logoAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-25, 0],
  });

  const glowScale = glowAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.9, 1.12],
  });

  const glowOpacity = glowAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.22, 0.42],
  });

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Animated background */}
      <View pointerEvents="none" style={styles.backgroundLayer}>
        <Animated.View
          style={[
            styles.glowOne,
            {
              transform: [{ scale: glowScale }],
              opacity: glowOpacity,
            },
          ]}
        />

        <Animated.View
          style={[
            styles.glowTwo,
            {
              transform: [{ scale: glowScale }],
            },
          ]}
        />

        <View style={styles.gridLineOne} />
        <View style={styles.gridLineTwo} />
      </View>

      <VerifyEmailModal
        email={verifyEmail}
        sendOnOpen
        onVerified={() => {
          setVerifyEmail(null);
          setSuccessMessage('Email verified. Logging you in...');
          handleLogin();
        }}
        onLater={() => setVerifyEmail(null)}
      />

      <ChangePasswordModal
        visible={passwordPrompt !== null}
        email={email}
        first
        onDone={() => {
          const role = passwordPrompt?.role;
          setPasswordPrompt(null);
          if (role) continueAfterLogin(role);
        }}
      />

      <ForgotPasswordModal
        visible={forgotOpen}
        initialEmail={email}
        onClose={() => setForgotOpen(false)}
        onDone={(doneEmail, remaining) => {
          setForgotOpen(false);
          setEmail(doneEmail);
          setPassword('');
          setSuccessMessage(
            'Password updated. Log in with your new password.' +
              (typeof remaining === 'number'
                ? ` You have ${remaining} password reset${remaining === 1 ? '' : 's'} left this month.`
                : ''),
          );
        }}
      />

      {/* Error popup */}
      <Modal
        visible={!!errorMessage}
        transparent
        animationType="fade"
        onRequestClose={() => setErrorMessage('')}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setErrorMessage('')}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalIconWrap}>
              <Ionicons
                name="alert-circle"
                size={34}
                color={COLORS.danger}
              />
            </View>

            <Text style={styles.modalTitle}>
              Sign in failed
            </Text>

            <Text style={styles.modalMessage}>
              {errorMessage}
            </Text>

            <Pressable
              onPress={() => setErrorMessage('')}
              style={({ pressed }) => [
                styles.modalButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.modalButtonText}>OK</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 30 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Logo */}
          <Animated.View
            style={[
              styles.logoSection,
              {
                opacity: logoAnim,
                transform: [
                  { translateY: logoTranslateY },
                  { scale: logoAnim },
                ],
              },
            ]}
          >
            <View style={styles.logoGlow} />

            <View style={styles.logoContainer}>
              <Image
                source={require('../assets/images/pkc-logo-480.png')}
                style={styles.logo}
                resizeMode="contain"
              />
            </View>

            <Text style={styles.brand}>{APP_NAME.toUpperCase()}</Text>

            <Text style={styles.tagline}>
              POWERED BY BIZOFT
            </Text>
          </Animated.View>

          {/* Login card */}
          <Animated.View
            style={[
              styles.card,
              {
                opacity: cardAnim,
                transform: [{ translateY: cardTranslateY }],
              },
            ]}
          >
            <View style={styles.cardAccent} />

            <View style={styles.headingRow}>
              <View>
                <Text style={styles.title}>Welcome back</Text>

                <Text style={styles.subtitle}>
                  Sign in to continue to your account
                </Text>
              </View>

              <View style={styles.lockIcon}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={22}
                  color={COLORS.cyan}
                />
              </View>
            </View>

            {/* Success */}
            {successMessage ? (
              <View style={styles.messageBoxSuccess}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={20}
                  color={COLORS.success}
                />

                <Text style={styles.successText}>
                  {successMessage}
                </Text>
              </View>
            ) : null}

            {/* Email */}
            <View style={styles.field}>
              <Text style={styles.label}>
                EMAIL ADDRESS
              </Text>

              <View style={styles.inputWrapper}>
                <Ionicons
                  name="mail-outline"
                  size={20}
                  color={COLORS.muted}
                  style={styles.inputIcon}
                />

                <TextInput
                  value={email}
                  onChangeText={(value) => {
                    setEmail(value);
                    setErrorMessage('');
                  }}
                  placeholder="you@example.com"
                  placeholderTextColor="#587086"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  style={styles.input}
                  editable={!loading}
                />
              </View>
            </View>

            {/* Password */}
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>
                  PASSWORD
                </Text>
              </View>

              <View style={styles.inputWrapper}>
                <Ionicons
                  name="lock-closed-outline"
                  size={20}
                  color={COLORS.muted}
                  style={styles.inputIcon}
                />

                <TextInput
                  value={password}
                  onChangeText={(value) => {
                    setPassword(value);
                    setErrorMessage('');
                  }}
                  placeholder="Enter your password"
                  placeholderTextColor="#587086"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="password"
                  style={styles.input}
                  editable={!loading}
                  onSubmitEditing={handleLogin}
                />

                <Pressable
                  onPress={() =>
                    setShowPassword((value) => !value)
                  }
                  style={styles.eyeButton}
                  hitSlop={10}
                  disabled={loading}
                >
                  <Ionicons
                    name={
                      showPassword
                        ? 'eye-off-outline'
                        : 'eye-outline'
                    }
                    size={21}
                    color={COLORS.muted}
                  />
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={() => setForgotOpen(true)}
              style={styles.forgotRow}
              hitSlop={8}
            >
              <Text style={styles.forgotText}>
                Forgot password?
              </Text>
            </Pressable>

            {/* Login */}
            <Pressable
              onPress={handleLogin}
              disabled={loading}
              style={({ pressed }) => [
                styles.loginButton,
                pressed &&
                  !loading &&
                  styles.buttonPressed,
                loading && styles.buttonDisabled,
              ]}
            >
              <View style={styles.buttonShine} />

              {loading ? (
                <View style={styles.loadingContent}>
                  <ActivityIndicator
                    size="small"
                    color="#001018"
                  />

                  <Text style={styles.loadingText}>
                    Signing in…
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={styles.loginButtonText}>
                    Sign in
                  </Text>

                  <View style={styles.arrowCircle}>
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={COLORS.white}
                    />
                  </View>
                </>
              )}
            </Pressable>

            {/* Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.divider} />

              <Text style={styles.dividerText}>
                OR
              </Text>

              <View style={styles.divider} />
            </View>

            {/* Signup */}
            <View style={styles.signupRow}>
              <Text style={styles.signupText}>
                Don't have an account?
              </Text>

              <Pressable
                onPress={goToSignup}
                disabled={loading}
                hitSlop={8}
              >
                <Text style={styles.signupLink}>
                  Create an account
                </Text>
              </Pressable>
            </View>
          </Animated.View>

          <Text style={styles.footerText}>
            SECURE • FAST • BUILT FOR BUSINESS
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  forgotRow: {
    alignSelf: 'flex-end',
    marginTop: -6,
    marginBottom: 16,
  },

  forgotText: {
    color: COLORS.cyanBright,
    fontSize: 13,
    fontWeight: '800',
  },

  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },

  keyboardContainer: {
    flex: 1,
  },

  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 16,
    paddingBottom: 30,
    justifyContent: 'center',
  },

  backgroundLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },

  glowOne: {
    position: 'absolute',
    width: 390,
    height: 390,
    borderRadius: 195,
    backgroundColor: COLORS.cyanDark,
    top: -210,
    right: -180,
  },

  glowTwo: {
    position: 'absolute',
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: '#102A56',
    bottom: -190,
    left: -190,
    opacity: 0.42,
  },

  gridLineOne: {
    position: 'absolute',
    width: 1,
    height: '100%',
    backgroundColor: '#0C2639',
    left: '18%',
    opacity: 0.25,
  },

  gridLineTwo: {
    position: 'absolute',
    width: 1,
    height: '100%',
    backgroundColor: '#0C2639',
    right: '18%',
    opacity: 0.18,
  },

  logoSection: {
    alignItems: 'center',
    marginBottom: 24,
  },

  logoGlow: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: COLORS.cyan,
    opacity: 0.08,
  },

  logoContainer: {
    width: 125,
    height: 125,
    alignItems: 'center',
    justifyContent: 'center',
  },

  logo: {
    width: 115,
    height: 115,
  },

  brand: {
    color: COLORS.white,
    fontSize: 25,
    fontWeight: '900',
    letterSpacing: 2.5,
    marginTop: 2,
  },

  tagline: {
    color: COLORS.cyan,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2.1,
    marginTop: 6,
  },

  card: {
    width: '100%',
    maxWidth: 500,
    alignSelf: 'center',
    backgroundColor: COLORS.card,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    padding: 22,
    overflow: 'hidden',

    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 18,
    },
    shadowOpacity: 0.4,
    shadowRadius: 30,
    elevation: 15,
  },

  cardAccent: {
    position: 'absolute',
    top: 0,
    left: 28,
    right: 28,
    height: 2,
    backgroundColor: COLORS.cyan,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
  },

  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 23,
  },

  title: {
    color: COLORS.white,
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.5,
  },

  subtitle: {
    color: COLORS.muted,
    fontSize: 13,
    marginTop: 6,
    lineHeight: 19,
  },

  lockIcon: {
    width: 45,
    height: 45,
    borderRadius: 14,
    backgroundColor: '#062738',
    borderWidth: 1,
    borderColor: '#12455B',
    alignItems: 'center',
    justifyContent: 'center',
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 9, 20, 0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },

  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.card,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#5E1F31',
    padding: 26,
    alignItems: 'center',

    shadowColor: '#000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
    elevation: 14,
  },

  modalIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#2B101A',
    borderWidth: 1,
    borderColor: '#5E1F31',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },

  modalTitle: {
    color: COLORS.white,
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 8,
  },

  modalMessage: {
    color: COLORS.muted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },

  modalButton: {
    width: '100%',
    height: 48,
    borderRadius: 13,
    backgroundColor: COLORS.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },

  modalButtonText: {
    color: '#00141B',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
  },

  messageBoxSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#06271F',
    borderWidth: 1,
    borderColor: '#115B49',
    borderRadius: 13,
    padding: 12,
    marginBottom: 16,
    gap: 9,
  },

  successText: {
    flex: 1,
    color: '#6EE7B7',
    fontSize: 13,
  },

  field: {
    marginBottom: 17,
  },

  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },

  label: {
    color: '#9FB4C7',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.25,
    marginBottom: 8,
  },

  inputWrapper: {
    height: 56,
    backgroundColor: COLORS.input,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
  },

  inputIcon: {
    marginLeft: 16,
  },

  input: {
    flex: 1,
    height: '100%',
    color: COLORS.white,
    fontSize: 15,
    paddingHorizontal: 12,
  },

  eyeButton: {
    width: 50,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },

  loginButton: {
    height: 58,
    borderRadius: 16,
    backgroundColor: COLORS.cyan,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: 4,

    shadowColor: COLORS.cyan,
    shadowOffset: {
      width: 0,
      height: 7,
    },
    shadowOpacity: 0.24,
    shadowRadius: 13,
    elevation: 7,
  },

  buttonShine: {
    position: 'absolute',
    width: 120,
    height: 100,
    backgroundColor: '#FFFFFF',
    opacity: 0.07,
    transform: [{ rotate: '20deg' }],
    left: -40,
  },

  loginButtonText: {
    color: '#00141B',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },

  loadingContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },

  loadingText: {
    color: '#00141B',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.3,
  },

  arrowCircle: {
    width: 31,
    height: 31,
    borderRadius: 16,
    backgroundColor: '#073B4C',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },

  buttonPressed: {
    transform: [{ scale: 0.985 }],
    opacity: 0.9,
  },

  buttonDisabled: {
    opacity: 0.65,
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 21,
  },

  divider: {
    flex: 1,
    height: 1,
    backgroundColor: '#163047',
  },

  dividerText: {
    color: '#60798D',
    fontSize: 12,
    fontWeight: '800',
    marginHorizontal: 12,
    letterSpacing: 1,
  },

  signupRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
  },

  signupText: {
    color: COLORS.muted,
    fontSize: 13,
  },

  signupLink: {
    color: COLORS.cyanBright,
    fontSize: 13,
    fontWeight: '800',
    marginLeft: 5,
  },

  footerText: {
    color: '#5F7C90',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.6,
    textAlign: 'center',
    marginTop: 22,
  },
});
