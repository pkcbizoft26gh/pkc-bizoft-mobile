import { useLocalSearchParams, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { friendlyError } from '@/lib/errors'
import { SkeletonScreen } from '@/components/Skeleton'
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Alert } from '@/components/AppAlert'
import { supabase } from '../../lib/supabase';
import { colors, radii } from '../../constants/theme';
import { tourRef, tourScroll } from '@/lib/tour'
import { useLiveRefresh } from '@/lib/live'
import { APP_NAME, currentBusiness, useBusiness } from '@/lib/business'
import { mainLineMatch } from '../../lib/currentLine'


// Lets the app tour scroll this screen to the element it points at.
const tourScrollRef = tourScroll('/referrals')
type PayoutMethod = 'GCash' | 'Maya' | 'Bank' | 'Other';

type Client = {
  id: string;
  customer_name: string | null;
  referral_code: string | null;
  user_id: string | null;
};

type Referral = {
  id: string;
  referral_code: string;
  referred_client_id: string | null;
  installation_discount: number | null;
  installation_discount_status: string | null;
  status: string | null;
  created_at: string;
  updated_at: string | null;
};

type ReferralReward = {
  id: string;
  referral_id: string;
  referrer_client_id: string;
  amount: number;
  status: string;
  eligible_at: string | null;
  withdrawal_id: string | null;
  created_at: string;
};

type ReferralWithdrawal = {
  id: string;
  referrer_client_id: string;
  gross_amount: number;
  transfer_fee: number;
  net_amount: number;
  payout_method: string;
  payout_account_name: string;
  payout_account_number: string;
  payout_notes: string | null;
  status: string;
  accounting_notes: string | null;
  requested_at: string;
  processed_at: string | null;
  created_at: string;
  updated_at: string | null;
  // Filled in once Accounting has paid or refused the request.
  payout_reference?: string | null;
  reject_reason?: string | null;
};

type MyReferrer = {
  has_referrer: boolean;
  referrer_name?: string;
  can_enter: boolean;
  installed?: boolean;
};

type ReferredCustomer = {
  client_id: string;
  display_name: string;
  stage: string;
  joined_at: string | null;
  reward_amount: number | null;
};

// Each business sets its own referral reward and transfer fee (my_business()).
// Read at call time so callbacks never hold an old value; the original 250 / 5 are the fallback.
const transferFee = () => currentBusiness()?.referral_fee ?? 5;
const rewardAmount = () => currentBusiness()?.referral_reward ?? 250;
const pesoWhole = (v: number) => `₱${v.toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

// Referral shares open the website's Get the app page (not the raw APK file), which shows the code.
const APP_DOWNLOAD_URL = 'https://bizoftph.com/download'
// Chat apps don't make pkcbizoft:// tappable, so this https page hands over to the app.
const APP_OPEN_URL = 'https://bizoftph.com/open-app';

const PAYOUT_METHODS: PayoutMethod[] = [
  'GCash',
  'Maya',
  'Bank',
  'Other',
];

// Where a referred friend is: signed up, applied (Accounting checking their
// payment), approved (waiting for installation), installed (reward earned).
const REFERRAL_STEPS = ['Signed up', 'Applied', 'Approved', 'Installed'];

function referralStep(stage: string) {
  const s = stage.toLowerCase();
  if (s.startsWith('installed')) return 3;
  if (s.startsWith('approved') || s.includes('waiting for installation')) return 2;
  if (s.startsWith('applied')) return 1;
  return 0;
}

export default function ReferralsScreen() {
  const biz = useBusiness();
  const bizName = biz?.name ?? APP_NAME;
  const reward = pesoWhole(biz?.referral_reward ?? rewardAmount());
  const referralsOff = biz ? !biz.referral_enabled : false;
  const router = useRouter();
  const params = useLocalSearchParams<{ ref?: string }>();
  const [userId, setUserId] = useState<string | null>(null);
  const [client, setClient] = useState<Client | null>(null);

  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [rewards, setRewards] = useState<ReferralReward[]>([]);
  const [withdrawals, setWithdrawals] = useState<ReferralWithdrawal[]>([]);

  const [myReferrer, setMyReferrer] = useState<MyReferrer | null>(null);
  const [referred, setReferred] = useState<ReferredCustomer[]>([]);
  const [enteredCode, setEnteredCode] = useState('');
  const [savingCode, setSavingCode] = useState(false);

  // Opened from a friend's referral link while already signed in: fill in their code.
  useEffect(() => {
    if (params.ref) setEnteredCode(String(params.ref).toUpperCase());
  }, [params.ref]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submittingWithdrawal, setSubmittingWithdrawal] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const [showWithdrawForm, setShowWithdrawForm] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>('GCash');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [payoutNotes, setPayoutNotes] = useState('');

  const loadReferralData = useCallback(async (showLoader = true) => {
    try {
      if (showLoader) {
        setLoading(true);
      }

      setError(null);

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) {
        throw userError;
      }

      if (!user) {
        setUserId(null);
        setClient(null);
        setReferrals([]);
        setRewards([]);
        setWithdrawals([]);
        return;
      }

      setUserId(user.id);

      const { data: clientData, error: clientError } = await supabase
        .from('clients')
        .select(
          'id, customer_name, referral_code, user_id'
        )
        .match(await mainLineMatch(user.id)).limit(1)
        .maybeSingle();

      if (clientError) {
        throw clientError;
      }

      if (!clientData) {
        setClient(null);
        setReferrals([]);
        setRewards([]);
        setWithdrawals([]);
        return;
      }

      setClient(clientData as Client);

      // Who referred me, and who I brought in. Older databases may not have these yet.
      const [referrerResult, referredResult] = await Promise.all([
        supabase.rpc('my_referrer'),
        supabase.rpc('my_referred_customers'),
      ]);
      setMyReferrer(referrerResult.error ? null : (referrerResult.data as MyReferrer));
      setReferred(
        referredResult.error ? [] : ((referredResult.data ?? []) as ReferredCustomer[])
      );

      const [
        referralsResult,
        rewardsResult,
        withdrawalsResult,
      ] = await Promise.all([
        supabase
          .from('referrals')
          .select(
            `
              id,
              referral_code,
              referred_client_id,
              installation_discount,
              installation_discount_status,
              status,
              created_at,
              updated_at
            `
          )
          .eq('referrer_client_id', clientData.id)
          .order('created_at', { ascending: false }),

        supabase
          .from('referral_rewards')
          .select(
            `
              id,
              referral_id,
              referrer_client_id,
              amount,
              status,
              eligible_at,
              withdrawal_id,
              created_at
            `
          )
          .eq('referrer_client_id', clientData.id)
          .order('created_at', { ascending: false }),

        supabase
          .from('referral_withdrawals')
          .select(
            `
              id,
              referrer_client_id,
              gross_amount,
              transfer_fee,
              net_amount,
              payout_method,
              payout_account_name,
              payout_account_number,
              payout_notes,
              status,
              accounting_notes,
              requested_at,
              processed_at,
              created_at,
              updated_at
            `
          )
          .eq('referrer_client_id', clientData.id)
          .order('requested_at', { ascending: false }),
      ]);

      if (referralsResult.error) {
        throw referralsResult.error;
      }

      if (rewardsResult.error) {
        /*
         * If the referral_rewards table has not been created yet,
         * the page still loads the referral information instead of
         * completely failing.
         */
        const message = rewardsResult.error.message?.toLowerCase() ?? '';

        if (
          message.includes('relation') &&
          message.includes('referral_rewards')
        ) {
          setRewards([]);
        } else {
          throw rewardsResult.error;
        }
      } else {
        setRewards((rewardsResult.data ?? []) as ReferralReward[]);
      }

      if (withdrawalsResult.error) {
        const message =
          withdrawalsResult.error.message?.toLowerCase() ?? '';

        if (
          message.includes('relation') &&
          message.includes('referral_withdrawals')
        ) {
          setWithdrawals([]);
        } else {
          throw withdrawalsResult.error;
        }
      } else {
        const rows = (withdrawalsResult.data ?? []) as ReferralWithdrawal[];

        // The payout reference and refusal reason are newer columns; an older
        // database simply does not have them, so they are read separately.
        const extra = await supabase
          .from('referral_withdrawals')
          .select('id, payout_reference, reject_reason')
          .eq('referrer_client_id', clientData.id);

        const extras = new Map(
          (extra.error ? [] : extra.data ?? []).map((row) => [row.id, row])
        );

        setWithdrawals(
          rows.map((row) => ({ ...row, ...(extras.get(row.id) ?? {}) }))
        );
      }

      setReferrals((referralsResult.data ?? []) as Referral[]);
    } catch (err: any) {
      console.error('Referral loading error:', err);

      setError(
        friendlyError(err, 'Unable to load your referral information.')
      );
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  }, []);

  // Referrals, rewards and payouts: show changes as they happen.
  useLiveRefresh(['referrals', 'referral_rewards', 'referral_withdrawals', 'clients'], () => loadReferralData(false))

  useEffect(() => {
    loadReferralData();
  }, [loadReferralData]);

  const onRefresh = useCallback(async () => {
    try {
      setRefreshing(true);
      await loadReferralData(false);
    } finally {
      setRefreshing(false);
    }
  }, [loadReferralData]);

  const referralCode = client?.referral_code?.trim() || '';

  const shareReferral = async () => {
    if (!referralCode) {
      Alert.alert(
        'Referral Code Unavailable',
        'Your referral code has not been assigned yet.'
      );
      return;
    }

    try {
      await Share.share({
        title: `${bizName} Referral`,
        message:
          `Join ${bizName}!\n\n` +
          `1. Download the app:\n${APP_DOWNLOAD_URL}?ref=${encodeURIComponent(referralCode)}\n\n` +
          `2. When you sign up, enter this referral code so it's linked to me:\n${referralCode}\n\n` +
          `Already have the app? Open this link instead and the code is filled in for you:
${APP_OPEN_URL}?ref=${encodeURIComponent(referralCode)}`,
      });
    } catch (err) {
      console.error('Share referral error:', err);
    }
  };

  const saveReferrerCode = async () => {
    const code = enteredCode.trim();

    if (!code) {
      Alert.alert('Enter a code', 'Type the referral code your friend gave you.');
      return;
    }

    try {
      setSavingCode(true);

      const { data, error: rpcError } = await supabase.rpc('set_my_referrer', {
        p_code: code,
      });

      if (rpcError) {
        throw rpcError;
      }

      setEnteredCode('');
      // This popup is the welcome, so the home screen doesn't repeat it.
      if (client?.id) {
        await AsyncStorage.setItem(`referral-welcome:${client.id}`, '1').catch(() => {});
      }
      await loadReferralData(false);

      Alert.alert(
        'Referred successfully!',
        `Welcome! You were referred by ${(data as any)?.referrer_name ?? 'your friend'}. They earn their reward once you subscribe to a plan and your installation is done.`,
        [
          { text: 'Later', style: 'cancel' },
          { text: 'Choose a plan', onPress: () => router.push('/payment') },
        ]
      );
    } catch (err: any) {
      Alert.alert(
        'Could not add the code',
        err?.message || 'Please try again.'
      );
    } finally {
      setSavingCode(false);
    }
  };

  // People who used my code: counted from the live list so waiting friends show too.
  const successfulReferralCount = useMemo(
    () => referred.filter((person) => person.stage === 'Installed').length,
    [referred]
  );

  const pendingReferralCount = useMemo(
    () => referred.filter((person) => person.stage !== 'Installed').length,
    [referred]
  );

  const eligibleRewards = useMemo(() => {
    return rewards.filter(
      (reward) =>
        reward.status.toLowerCase() === 'eligible'
    );
  }, [rewards]);

  const reservedRewards = useMemo(() => {
    return rewards.filter(
      (reward) =>
        reward.status.toLowerCase() === 'reserved'
    );
  }, [rewards]);

  const withdrawnRewards = useMemo(() => {
    return rewards.filter(
      (reward) =>
        reward.status.toLowerCase() === 'withdrawn'
    );
  }, [rewards]);

  const availableBalance = useMemo(() => {
    return eligibleRewards.reduce(
      (total, reward) => total + Number(reward.amount || 0),
      0
    );
  }, [eligibleRewards]);

  const reservedBalance = useMemo(() => {
    return reservedRewards.reduce(
      (total, reward) => total + Number(reward.amount || 0),
      0
    );
  }, [reservedRewards]);

  const withdrawnBalance = useMemo(() => {
    return withdrawnRewards.reduce(
      (total, reward) => total + Number(reward.amount || 0),
      0
    );
  }, [withdrawnRewards]);

  const totalEarned = useMemo(() => {
    return rewards.reduce(
      (total, reward) => total + Number(reward.amount || 0),
      0
    );
  }, [rewards]);

  // One withdrawal at a time: waiting for Accounting, or being paid out.
  const hasPendingWithdrawal = useMemo(() => {
    return withdrawals.some((withdrawal) =>
      ['pending', 'processing'].includes(
        (withdrawal.status || '').toLowerCase()
      )
    );
  }, [withdrawals]);

  // Rewards are withdrawn whole (one reward each), never in pieces.
  const rewardUnit = useMemo(() => {
    const amounts = eligibleRewards
      .map((reward) => Number(reward.amount))
      .filter((value) => value > 0);

    return amounts.length > 0 ? Math.min(...amounts) : rewardAmount();
  }, [eligibleRewards]);

  const cancelWithdrawal = (withdrawal: ReferralWithdrawal) => {
    Alert.alert(
      'Cancel this withdrawal?',
      `Your ${formatPeso(Number(withdrawal.gross_amount))} goes back to your available referral balance.`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error: cancelError } = await supabase.rpc(
                'cancel_my_referral_withdrawal',
                { p_withdrawal_id: withdrawal.id }
              );

              if (cancelError) {
                throw cancelError;
              }

              await loadReferralData(false);
            } catch (err: any) {
              Alert.alert(
                'Could not cancel',
                err?.message || 'Please try again.'
              );
            }
          },
        },
      ]
    );
  };

  const calculatedNetAmount = useMemo(() => {
    const amount = Number(withdrawAmount);

    if (!Number.isFinite(amount) || amount <= 0) {
      return 0;
    }

    return Math.max(0, amount - transferFee());
  }, [withdrawAmount]);

  const resetWithdrawalForm = () => {
    setWithdrawAmount('');
    setPayoutMethod('GCash');
    setAccountName('');
    setAccountNumber('');
    setPayoutNotes('');
  };

  const openWithdrawForm = () => {
    if (hasPendingWithdrawal) {
      Alert.alert(
        'Withdrawal Already Pending',
        'You already have a withdrawal request waiting for accounting to process. Please wait for it to be completed before submitting another one.'
      );
      return;
    }

    if (availableBalance <= 0) {
      Alert.alert(
        'No Available Balance',
        'There is currently no referral balance available for withdrawal. New rewards will appear here after accounting confirms qualifying referrals.'
      );
      return;
    }

    setWithdrawAmount(availableBalance.toFixed(2));
    setShowWithdrawForm(true);
  };

  const closeWithdrawForm = () => {
    if (submittingWithdrawal) {
      return;
    }

    setShowWithdrawForm(false);
    resetWithdrawalForm();
  };

  const submitWithdrawal = async () => {
    if (!userId || !client) {
      Alert.alert(
        'Unable to Continue',
        'Your customer account could not be found.'
      );
      return;
    }

    if (hasPendingWithdrawal) {
      Alert.alert(
        'Withdrawal Already Pending',
        'You already have a withdrawal request waiting for accounting to process.'
      );
      return;
    }

    const rawAmount = Number(
      withdrawAmount.replace(/,/g, '').trim()
    );

    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      Alert.alert(
        'Invalid Amount',
        'Enter a valid withdrawal amount.'
      );
      return;
    }

    const amount = Math.round(rawAmount * 100) / 100;

    if (amount > availableBalance) {
      Alert.alert(
        'Insufficient Balance',
        `Your available referral balance is ₱${availableBalance.toFixed(
          2
        )}.`
      );
      return;
    }

    if (amount <= transferFee()) {
      Alert.alert(
        'Amount Too Small',
        `The withdrawal amount must be greater than the ₱${transferFee()} transfer fee.`
      );
      return;
    }

    if (Math.round(amount * 100) % Math.round(rewardUnit * 100) !== 0) {
      Alert.alert(
        'Whole Rewards Only',
        `Each referral reward is ₱${rewardUnit.toFixed(2)}, so you can withdraw ₱${rewardUnit.toFixed(2)}, ₱${(rewardUnit * 2).toFixed(2)} and so on, up to ₱${availableBalance.toFixed(2)}.`
      );
      return;
    }

    const trimmedAccountName = accountName.trim();
    const trimmedAccountNumber = accountNumber.trim();
    const trimmedNotes = payoutNotes.trim();

    if (!trimmedAccountName) {
      Alert.alert(
        'Account Name Required',
        'Enter the name registered on your GCash, Maya, bank, or other payout account.'
      );
      return;
    }

    if (!trimmedAccountNumber) {
      Alert.alert(
        'Account Number Required',
        'Enter your mobile number or bank/account number.'
      );
      return;
    }

    const netAmount = Math.round((amount - transferFee()) * 100) / 100;

    Alert.alert(
      'Confirm Withdrawal',
      `${
        transferFee() > 0
          ? `Gross amount: ₱${amount.toFixed(2)}\nTransfer fee: ₱${transferFee().toFixed(2)}\nNet payout: ₱${netAmount.toFixed(2)}`
          : `Amount: ₱${amount.toFixed(2)}`
      }\n\nPayout method: ${payoutMethod}\nAccount: ${trimmedAccountNumber}\n\nSubmit this withdrawal request to accounting?`,
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Submit',
          onPress: async () => {
            try {
              setSubmittingWithdrawal(true);

              /*
               * The mobile app only creates the withdrawal request.
               * Accounting/backend remains responsible for reserving
               * the eligible rewards and processing the actual payout.
               *
               * The database should enforce that:
               * - only eligible rewards can be withdrawn
               * - rewards cannot be withdrawn twice
               * - the withdrawal cannot exceed available balance
               * - the business transfer fee is applied
               */
              // The database checks the real balance, reserves the rewards
              // and applies the fee; the amounts above are only for display.
              const { error: withdrawalError } = await supabase.rpc(
                'request_referral_withdrawal',
                {
                  p_amount: amount,
                  p_method: payoutMethod,
                  p_account_name: trimmedAccountName,
                  p_account_number: trimmedAccountNumber,
                  p_notes: trimmedNotes || null,
                }
              );

              if (withdrawalError) {
                throw withdrawalError;
              }

              setShowWithdrawForm(false);
              resetWithdrawalForm();

              Alert.alert(
                'Withdrawal Submitted',
                `Your ₱${amount.toFixed(2)} referral withdrawal request was submitted to accounting.${
                  transferFee() > 0 ? `\n\nNet payout after the ₱${transferFee()} transfer fee: ₱${netAmount.toFixed(2)}.` : ''
                }\n\nThe request will remain pending until accounting processes it.`
              );

              await loadReferralData(false);
            } catch (err: any) {
              console.error(
                'Referral withdrawal error:',
                err
              );

              Alert.alert(
                'Withdrawal Failed',
                friendlyError(err, 'Unable to submit your withdrawal request. Please try again.')
              );
            } finally {
              setSubmittingWithdrawal(false);
            }
          },
        },
      ]
    );
  };

  const formatDate = (value: string | null | undefined) => {
    if (!value) {
      return '—';
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return '—';
    }

    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatPeso = (amount: number) => {
    return `₱${Number(amount || 0).toLocaleString(
      'en-PH',
      {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }
    )}`;
  };

  const getStatusTone = (status: string | null) => {
    const normalized = (status || '').toLowerCase();

    if (
      normalized === 'paid' ||
      normalized === 'successful' ||
      normalized === 'completed' ||
      normalized === 'eligible' ||
      normalized === 'success'
    ) {
      return 'success';
    }

    if (
      normalized === 'rejected' ||
      normalized === 'cancelled' ||
      normalized === 'failed'
    ) {
      return 'danger';
    }

    if (
      normalized === 'processing' ||
      normalized === 'reserved'
    ) {
      return 'info';
    }

    return 'warning';
  };

  if (loading) {
    return <SkeletonScreen variant="home" />
  }

  if (!userId) {
    return (
      <View style={styles.centerScreen}>
        <Text style={styles.emptyTitle}>
          Sign in required
        </Text>
        <Text style={styles.emptyText}>
          Please sign in to view your referral account.
        </Text>
      </View>
    );
  }

  if (!client) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.emptyContainer}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
      >
        <View style={styles.emptyIcon}>
          <Text style={styles.emptyIconText}>₱</Text>
        </View>

        <Text style={styles.emptyTitle}>
          Referral account not ready
        </Text>

        <Text style={styles.emptyText}>
          No customer account was found for this login. Once
          your customer profile is available, your referral
          information will appear here.
        </Text>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>
              {error}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        ref={tourScrollRef}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.eyebrow}>
            REFERRAL PROGRAM
          </Text>

          <Text style={styles.title}>
            Refer & Earn
          </Text>

          <Text style={styles.subtitle}>
            {referralsOff
              ? `${bizName} is not running a referral program right now.`
              : `Earn ${reward} for every qualifying customer referral.`}
          </Text>
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorTitle}>
              Unable to load some referral data
            </Text>

            <Text style={styles.errorText}>
              {error}
            </Text>

            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => loadReferralData()}
            >
              <Text style={styles.retryButtonText}>
                Try Again
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.codeCard}>
          <View style={styles.codeCardTop}>
            <View>
              <Text style={styles.cardLabel}>
                YOUR REFERRAL CODE
              </Text>

              <Text style={styles.referralCode}>
                {referralCode || 'Not assigned'}
              </Text>
            </View>

            <View style={styles.codeIcon}>
              <Text style={styles.codeIconText}>
                ↗
              </Text>
            </View>
          </View>

          <Text style={styles.codeDescription}>
            Share this code with someone who wants to become
            a {bizName} customer.
          </Text>

          <TouchableOpacity
            ref={tourRef('ref-share')}
            style={[
              styles.shareButton,
              !referralCode &&
                styles.disabledButton,
            ]}
            onPress={shareReferral}
            disabled={!referralCode}
          >
            <Text style={styles.shareButtonText}>
              Share Referral Code
            </Text>
          </TouchableOpacity>
        </View>

        {myReferrer?.has_referrer ? (
          <View style={styles.referredByCard}>
            <Text style={styles.cardLabel}>REFERRED BY</Text>

            <Text style={styles.referredByName}>
              {myReferrer.referrer_name}
            </Text>

            <Text style={styles.codeDescription}>
              {myReferrer.installed
                ? 'Thank you for joining through a friend. Their reward has been recorded.'
                : `Your friend earns ${reward} once you have subscribed to a plan and your installation is done. Nothing for you to do.`}
            </Text>
          </View>
        ) : myReferrer?.can_enter ? (
          <View style={styles.referredByCard}>
            <Text style={styles.cardLabel}>WERE YOU REFERRED?</Text>

            <Text style={styles.referredByHint}>
              If a friend told you about {bizName}, enter their code so they
              get their reward. They earn it once you subscribe to a plan and
              your installation is done, so add it before then. You cannot use
              the code of someone you referred.
            </Text>

            <TextInput
              value={enteredCode}
              onChangeText={(value) => setEnteredCode(value.toUpperCase())}
              placeholder="Friend's referral code"
              placeholderTextColor={colors.muted}
              style={styles.textInput}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!savingCode}
            />

            <TouchableOpacity
              style={[
                styles.shareButton,
                (savingCode || !enteredCode.trim()) && styles.disabledButton,
              ]}
              onPress={saveReferrerCode}
              disabled={savingCode || !enteredCode.trim()}
            >
              {savingCode ? (
                <ActivityIndicator color={colors.bg} />
              ) : (
                <Text style={styles.shareButtonText}>Add Referral Code</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.statsGrid}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>
              {referred.length}
            </Text>
            <Text style={styles.statLabel}>
              Friends Referred
            </Text>
          </View>

          <View style={styles.statCard}>
            <Text
              style={[
                styles.statValue,
                styles.successValue,
              ]}
            >
              {successfulReferralCount}
            </Text>
            <Text style={styles.statLabel}>
              Installed
            </Text>
          </View>

          <View style={styles.statCard}>
            <Text
              style={[
                styles.statValue,
                styles.warningValue,
              ]}
            >
              {pendingReferralCount}
            </Text>
            <Text style={styles.statLabel}>
              Waiting
            </Text>
          </View>

          <View style={styles.statCard}>
            <Text
              style={[
                styles.statValue,
                styles.accentValue,
              ]}
            >
              {formatPeso(totalEarned)}
            </Text>
            <Text style={styles.statLabel}>
              Total Earned
            </Text>
          </View>
        </View>

        <View style={styles.balanceCard}>
          <View style={styles.balanceHeader}>
            <View>
              <Text style={styles.cardLabel}>
                AVAILABLE REFERRAL BALANCE
              </Text>

              <Text style={styles.balanceAmount}>
                {formatPeso(availableBalance)}
              </Text>
            </View>

            <View style={styles.balanceIcon}>
              <Text style={styles.balanceIconText}>
                ₱
              </Text>
            </View>
          </View>

          <Text style={styles.balanceDescription}>
            You can let your referral rewards accumulate or
            withdraw your available balance whenever you want.
          </Text>

          {reservedBalance > 0 ? (
            <View style={styles.reservedRow}>
              <Text style={styles.reservedLabel}>
                Currently reserved:
              </Text>

              <Text style={styles.reservedValue}>
                {formatPeso(reservedBalance)}
              </Text>
            </View>
          ) : null}

          {hasPendingWithdrawal ? (
            <View style={styles.pendingWithdrawalNotice}>
              <Text style={styles.pendingWithdrawalText}>
                You have a withdrawal request awaiting accounting.
                You can submit a new one once it's processed.
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            ref={tourRef('ref-withdraw')}
            style={[
              styles.withdrawButton,
              (availableBalance <= 0 || hasPendingWithdrawal) &&
                styles.disabledButton,
            ]}
            onPress={openWithdrawForm}
            disabled={availableBalance <= 0 || hasPendingWithdrawal}
          >
            <Text style={styles.withdrawButtonText}>
              Withdraw Available Balance
            </Text>
          </TouchableOpacity>

          {Number(biz?.referral_fee ?? transferFee()) > 0 ? (
            <Text style={styles.feeNotice}>
              A {pesoWhole(biz?.referral_fee ?? transferFee())} transfer fee is deducted from each withdrawal.
            </Text>
          ) : null}
        </View>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Friends You Referred
            </Text>

            <Text style={styles.sectionSubtitle}>
              Everyone who signed up with your code, and where they are.
            </Text>
          </View>
        </View>

        {referred.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyCardTitle}>
              No friends yet
            </Text>

            <Text style={styles.emptyCardText}>
              Share your referral code. Your friend enters it when
              signing up, or later from their own Refer & Earn page.
            </Text>
          </View>
        ) : (
          referred.map((person) => {
            const installed = person.stage === 'Installed';
            const step = referralStep(person.stage);

            return (
              <View key={person.client_id} style={styles.referralCard}>
                <View style={styles.referralCardHeader}>
                  <View style={styles.referralAvatar}>
                    <Text style={styles.referralAvatarText}>
                      {person.display_name.charAt(0).toUpperCase()}
                    </Text>
                  </View>

                  <View style={styles.referralMain}>
                    <Text style={styles.referralTitle}>
                      {person.display_name}
                    </Text>

                    <Text style={styles.referralDate}>
                      {person.joined_at
                        ? `Joined ${formatDate(person.joined_at)}`
                        : 'Joined recently'}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.statusBadge,
                      installed ? styles.statusSuccess : styles.statusWarning,
                    ]}
                  >
                    <Text style={styles.statusText}>{person.stage}</Text>
                  </View>
                </View>

                <View style={styles.stepRow}>
                  {REFERRAL_STEPS.map((label, i) => (
                    <View key={label} style={styles.stepItem}>
                      <View style={[styles.stepBar, i <= step && (installed ? styles.stepBarDone : styles.stepBarOn)]} />
                      <Text style={[styles.stepLabel, i <= step && styles.stepLabelOn]} numberOfLines={1}>
                        {label}
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={styles.referralDetails}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Your reward</Text>

                    <Text
                      style={[styles.detailValue, installed && styles.rewardValue]}
                    >
                      {installed
                        ? formatPeso(Number(person.reward_amount ?? rewardAmount()))
                        : `${reward} after installation`}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })
        )}

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Referral Rewards
            </Text>

            <Text style={styles.sectionSubtitle}>
              Rewards confirmed by accounting.
            </Text>
          </View>
        </View>

        {rewards.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyCardTitle}>
              No confirmed rewards yet
            </Text>

            <Text style={styles.emptyCardText}>
              Qualifying {reward} rewards will appear here after
              accounting confirms the required payment.
            </Text>
          </View>
        ) : (
          rewards.map((reward) => {
            const statusTone = getStatusTone(
              reward.status
            );

            return (
              <View
                key={reward.id}
                style={styles.rewardCard}
              >
                <View>
                  <Text style={styles.rewardAmount}>
                    {formatPeso(
                      Number(reward.amount)
                    )}
                  </Text>

                  <Text style={styles.rewardDate}>
                    {reward.eligible_at
                      ? `Eligible ${formatDate(
                          reward.eligible_at
                        )}`
                      : `Created ${formatDate(
                          reward.created_at
                        )}`}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statusBadge,
                    statusTone === 'success' &&
                      styles.statusSuccess,
                    statusTone === 'danger' &&
                      styles.statusDanger,
                    statusTone === 'info' &&
                      styles.statusInfo,
                    statusTone === 'warning' &&
                      styles.statusWarning,
                  ]}
                >
                  <Text style={styles.statusText}>
                    {reward.status}
                  </Text>
                </View>
              </View>
            );
          })
        )}

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Withdrawal History
            </Text>

            <Text style={styles.sectionSubtitle}>
              Your submitted referral payout requests.
            </Text>
          </View>
        </View>

        {withdrawals.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyCardTitle}>
              No withdrawals yet
            </Text>

            <Text style={styles.emptyCardText}>
              You can withdraw your accumulated available
              referral balance whenever you choose.
            </Text>
          </View>
        ) : (
          withdrawals.map((withdrawal) => {
            const statusTone = getStatusTone(
              withdrawal.status
            );

            return (
              <View
                key={withdrawal.id}
                style={styles.withdrawalCard}
              >
                <View style={styles.withdrawalTop}>
                  <View>
                    <Text style={styles.withdrawalAmount}>
                      {formatPeso(
                        Number(
                          withdrawal.gross_amount
                        )
                      )}
                    </Text>

                    <Text style={styles.withdrawalDate}>
                      {formatDate(
                        withdrawal.requested_at
                      )}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.statusBadge,
                      statusTone === 'success' &&
                        styles.statusSuccess,
                      statusTone === 'danger' &&
                        styles.statusDanger,
                      statusTone === 'info' &&
                        styles.statusInfo,
                      statusTone === 'warning' &&
                        styles.statusWarning,
                    ]}
                  >
                    <Text style={styles.statusText}>
                      {withdrawal.status}
                    </Text>
                  </View>
                </View>

                <View style={styles.withdrawalDetails}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>
                      Payout Method
                    </Text>

                    <Text style={styles.detailValue}>
                      {withdrawal.payout_method}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>
                      Transfer Fee
                    </Text>

                    <Text style={styles.detailValue}>
                      {formatPeso(
                        Number(
                          withdrawal.transfer_fee
                        )
                      )}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>
                      Net Payout
                    </Text>

                    <Text
                      style={[
                        styles.detailValue,
                        styles.netValue,
                      ]}
                    >
                      {formatPeso(
                        Number(
                          withdrawal.net_amount
                        )
                      )}
                    </Text>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>
                      Account
                    </Text>

                    <Text
                      style={styles.detailValue}
                      numberOfLines={1}
                    >
                      {withdrawal.payout_account_number}
                    </Text>
                  </View>

                  {withdrawal.payout_reference ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        Payout Reference
                      </Text>

                      <Text
                        style={styles.detailValue}
                        numberOfLines={1}
                      >
                        {withdrawal.payout_reference}
                      </Text>
                    </View>
                  ) : null}

                  {withdrawal.reject_reason ? (
                    <View style={styles.accountingNote}>
                      <Text
                        style={
                          styles.accountingNoteLabel
                        }
                      >
                        Why it was not approved
                      </Text>

                      <Text
                        style={
                          styles.accountingNoteText
                        }
                      >
                        {withdrawal.reject_reason}
                      </Text>
                    </View>
                  ) : null}

                  {(withdrawal.status || '').toLowerCase() === 'pending' ? (
                    <Pressable
                      onPress={() => cancelWithdrawal(withdrawal)}
                      style={({ pressed }) => [
                        styles.cancelWithdrawal,
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <Text style={styles.cancelWithdrawalText}>
                        Cancel this request
                      </Text>
                    </Pressable>
                  ) : null}

                  {withdrawal.accounting_notes &&
                  withdrawal.accounting_notes !== withdrawal.reject_reason ? (
                    <View style={styles.accountingNote}>
                      <Text
                        style={
                          styles.accountingNoteLabel
                        }
                      >
                        Accounting Note
                      </Text>

                      <Text
                        style={
                          styles.accountingNoteText
                        }
                      >
                        {withdrawal.accounting_notes}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })
        )}

        {withdrawnBalance > 0 ? (
          <View style={styles.footerSummary}>
            <Text style={styles.footerSummaryLabel}>
              Total rewards already assigned to withdrawals
            </Text>

            <Text style={styles.footerSummaryValue}>
              {formatPeso(withdrawnBalance)}
            </Text>
          </View>
        ) : null}

        <View style={styles.infoCard}>
          <View style={styles.infoIcon}>
            <Text style={styles.infoIconText}>i</Text>
          </View>

          <View style={styles.infoContent}>
            <Text style={styles.infoTitle}>
              How referrals work
            </Text>

            <Text style={styles.infoText}>
              • You earn {reward} only after the referred first-time
              customer is installed and accounting confirms the
              qualifying payment. Registering alone earns nothing.
            </Text>

            <Text style={styles.infoText}>
              • Everyone can refer, including customers who joined
              through someone else's code. Share your own code above
              and earn {reward} for each friend you bring in.
            </Text>

            <Text style={styles.infoText}>
              • Withdrawals go to accounting, who review and pay
              them. The app never marks a payout as paid.
            </Text>
          </View>
        </View>

        <View style={styles.bottomSpacing} />
      </ScrollView>

      {showWithdrawForm ? (
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalEyebrow}>
                    REFERRAL BALANCE
                  </Text>

                  <Text style={styles.modalTitle}>
                    Withdraw Funds
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.closeButton}
                  onPress={closeWithdrawForm}
                  disabled={submittingWithdrawal}
                >
                  <Text style={styles.closeButtonText}>
                    ×
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.availableBox}>
                <Text style={styles.availableLabel}>
                  Available
                </Text>

                <Text style={styles.availableAmount}>
                  {formatPeso(availableBalance)}
                </Text>
              </View>

              <Text style={styles.inputLabel}>
                Withdrawal Amount
              </Text>

              <View style={styles.inputWrapper}>
                <Text style={styles.currencyPrefix}>
                  ₱
                </Text>

                <TextInput
                  value={withdrawAmount}
                  onChangeText={setWithdrawAmount}
                  placeholder="0.00"
                  placeholderTextColor={
                    colors.muted
                  }
                  keyboardType="decimal-pad"
                  style={styles.amountInput}
                  editable={!submittingWithdrawal}
                />
              </View>

              <Text style={styles.inputHint}>
                You may withdraw any amount up to your
                available balance.
              </Text>

              <Text style={styles.inputLabel}>
                Payout Method
              </Text>

              <View style={styles.methodRow}>
                {PAYOUT_METHODS.map((method) => {
                  const selected =
                    payoutMethod === method;

                  return (
                    <TouchableOpacity
                      key={method}
                      style={[
                        styles.methodButton,
                        selected &&
                          styles.methodButtonSelected,
                      ]}
                      onPress={() =>
                        setPayoutMethod(method)
                      }
                      disabled={
                        submittingWithdrawal
                      }
                    >
                      <Text
                        style={[
                          styles.methodButtonText,
                          selected &&
                            styles.methodButtonTextSelected,
                        ]}
                      >
                        {method}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.inputLabel}>
                Account Name
              </Text>

              <TextInput
                value={accountName}
                onChangeText={setAccountName}
                placeholder="Name registered on payout account"
                placeholderTextColor={colors.muted}
                style={styles.textInput}
                autoCapitalize="words"
                editable={!submittingWithdrawal}
              />

              <Text style={styles.inputLabel}>
                Mobile / Account Number
              </Text>

              <TextInput
                value={accountNumber}
                onChangeText={setAccountNumber}
                placeholder={
                  payoutMethod === 'GCash' ||
                  payoutMethod === 'Maya'
                    ? '09XXXXXXXXX'
                    : 'Account number'
                }
                placeholderTextColor={colors.muted}
                style={styles.textInput}
                keyboardType="default"
                editable={!submittingWithdrawal}
              />

              <Text style={styles.inputLabel}>
                Notes (Optional)
              </Text>

              <TextInput
                value={payoutNotes}
                onChangeText={setPayoutNotes}
                placeholder="Optional payout instructions"
                placeholderTextColor={colors.muted}
                style={[
                  styles.textInput,
                  styles.notesInput,
                ]}
                multiline
                textAlignVertical="top"
                editable={!submittingWithdrawal}
              />

              <View style={styles.calculationCard}>
                <View style={styles.calculationRow}>
                  <Text
                    style={styles.calculationLabel}
                  >
                    Gross Withdrawal
                  </Text>

                  <Text
                    style={styles.calculationValue}
                  >
                    {formatPeso(
                      Number(withdrawAmount) || 0
                    )}
                  </Text>
                </View>

                <View style={styles.calculationRow}>
                  <Text
                    style={styles.calculationLabel}
                  >
                    Transfer Fee
                  </Text>

                  <Text
                    style={[
                      styles.calculationValue,
                      styles.feeValue,
                    ]}
                  >
                    -{formatPeso(transferFee())}
                  </Text>
                </View>

                <View
                  style={styles.calculationDivider}
                />

                <View style={styles.calculationRow}>
                  <Text
                    style={styles.netLabel}
                  >
                    Net Payout
                  </Text>

                  <Text style={styles.netAmount}>
                    {formatPeso(
                      calculatedNetAmount
                    )}
                  </Text>
                </View>
              </View>

              <View style={styles.modalNotice}>
                <Text style={styles.modalNoticeText}>
                  Your request will be sent to accounting.
                  The payout is not automatically marked as
                  paid.
                </Text>
              </View>

              <TouchableOpacity
                style={[
                  styles.submitButton,
                  submittingWithdrawal &&
                    styles.disabledButton,
                ]}
                onPress={submitWithdrawal}
                disabled={submittingWithdrawal}
              >
                {submittingWithdrawal ? (
                  <ActivityIndicator
                    color={colors.bg}
                  />
                ) : (
                  <Text
                    style={
                      styles.submitButtonText
                    }
                  >
                    Submit Withdrawal Request
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.cancelButton}
                onPress={closeWithdrawForm}
                disabled={submittingWithdrawal}
              >
                <Text style={styles.cancelButtonText}>
                  Cancel
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function statusIsSuccessful(
  status: string | null
): boolean {
  const normalized = (status || '').toLowerCase();

  return [
    'successful',
    'completed',
    'installed',
    'qualified',
    'success',
  ].includes(normalized);
}

const styles = StyleSheet.create({
  stepRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 12,
  },
  stepItem: {
    flex: 1,
  },
  stepBar: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  stepBarOn: {
    backgroundColor: colors.medium,
  },
  stepBarDone: {
    backgroundColor: colors.success,
  },
  stepLabel: {
    marginTop: 5,
    fontSize: 10,
    fontWeight: '700',
    color: colors.muted,
  },
  stepLabelOn: {
    color: colors.text,
  },

  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },

  content: {
    padding: 20,
    paddingBottom: 40,
  },

  loadingScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },

  loadingText: {
    marginTop: 12,
    color: colors.muted,
    fontSize: 14,
  },

  centerScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },

  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },

  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 20,
  },

  emptyIconText: {
    color: colors.accent,
    fontSize: 30,
    fontWeight: '800',
  },

  emptyTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },

  emptyText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 420,
  },

  header: {
    marginBottom: 20,
  },

  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.6,
    marginBottom: 7,
  },

  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: -0.5,
  },

  subtitle: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 7,
  },

  errorBox: {
    backgroundColor: 'rgba(255, 92, 122, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 92, 122, 0.3)',
    borderRadius: radii.md,
    padding: 15,
    marginBottom: 16,
  },

  errorTitle: {
    color: colors.danger,
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 5,
  },

  errorText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },

  retryButton: {
    alignSelf: 'flex-start',
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radii.sm,
    backgroundColor: colors.danger,
  },

  retryButtonText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '800',
  },

  codeCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    marginBottom: 14,
  },

  codeCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  cardLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginBottom: 7,
  },

  referralCode: {
    color: colors.accent,
    fontSize: 25,
    fontWeight: '900',
    letterSpacing: 1,
  },

  codeIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },

  codeIconText: {
    color: colors.accent,
    fontSize: 22,
    fontWeight: '800',
  },

  codeDescription: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 14,
  },

  shareButton: {
    marginTop: 16,
    height: 46,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },

  shareButtonText: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '900',
  },

  disabledButton: {
    opacity: 0.45,
  },

  referredByCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    marginBottom: 14,
  },

  referredByName: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '900',
  },

  referredByHint: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 12,
  },

  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },

  statCard: {
    flexGrow: 1,
    width: '47%',
    minWidth: 145,
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
  },

  statValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 4,
  },

  statLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },

  successValue: {
    color: colors.success,
  },

  warningValue: {
    color: colors.warning,
  },

  accentValue: {
    color: colors.accent,
  },

  balanceCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 19,
    marginBottom: 14,
  },

  balanceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  balanceAmount: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: -0.5,
  },

  balanceIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
  },

  balanceIconText: {
    color: colors.accent,
    fontSize: 24,
    fontWeight: '900',
  },

  balanceDescription: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 14,
  },

  reservedRow: {
    marginTop: 13,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },

  reservedLabel: {
    color: colors.muted,
    fontSize: 12,
  },

  reservedValue: {
    color: colors.info,
    fontSize: 12,
    fontWeight: '800',
  },

  pendingWithdrawalNotice: {
    marginTop: 13,
    padding: 11,
    borderRadius: radii.sm,
    backgroundColor: 'rgba(255, 200, 87, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 200, 87, 0.25)',
  },

  pendingWithdrawalText: {
    color: colors.warning,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },

  withdrawButton: {
    height: 48,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
  },

  withdrawButtonText: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '900',
  },

  feeNotice: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: 12,
    marginTop: 9,
  },

  infoCard: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    marginBottom: 12,
  },

  infoIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 12,
  },

  infoIconText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '900',
  },

  infoContent: {
    flex: 1,
  },

  infoTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 5,
  },

  infoText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 19,
    marginBottom: 7,
  },

  sectionHeader: {
    marginTop: 15,
    marginBottom: 10,
  },

  sectionTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '900',
  },

  sectionSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },

  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    alignItems: 'center',
  },

  emptyCardTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 6,
  },

  emptyCardText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },

  referralCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    marginBottom: 10,
  },

  referralCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  referralAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 11,
  },

  referralAvatarText: {
    color: colors.accent,
    fontSize: 17,
    fontWeight: '900',
  },

  referralMain: {
    flex: 1,
  },

  referralTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },

  referralDate: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
  },

  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.round,
    borderWidth: 1,
  },

  statusSuccess: {
    backgroundColor: 'rgba(54, 224, 161, 0.1)',
    borderColor: 'rgba(54, 224, 161, 0.3)',
  },

  statusDanger: {
    backgroundColor: 'rgba(255, 92, 122, 0.1)',
    borderColor: 'rgba(255, 92, 122, 0.3)',
  },

  statusInfo: {
    backgroundColor: 'rgba(88, 166, 255, 0.1)',
    borderColor: 'rgba(88, 166, 255, 0.3)',
  },

  statusWarning: {
    backgroundColor: 'rgba(255, 200, 87, 0.1)',
    borderColor: 'rgba(255, 200, 87, 0.3)',
  },

  statusText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
  },

  referralDetails: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 11,
  },

  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 5,
  },

  detailLabel: {
    color: colors.muted,
    fontSize: 12,
    flex: 1,
  },

  detailValue: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
    flex: 1,
  },

  rewardValue: {
    color: colors.success,
  },

  rewardCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  rewardAmount: {
    color: colors.success,
    fontSize: 18,
    fontWeight: '900',
  },

  rewardDate: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },

  withdrawalCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    marginBottom: 10,
  },

  withdrawalTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },

  withdrawalAmount: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '900',
  },

  withdrawalDate: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },

  withdrawalDetails: {
    marginTop: 13,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 10,
  },

  netValue: {
    color: colors.success,
  },

  accountingNote: {
    backgroundColor: colors.input,
    borderRadius: radii.sm,
    padding: 10,
    marginTop: 8,
  },

  accountingNoteLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },

  accountingNoteText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
  },

  cancelWithdrawal: {
    alignSelf: 'flex-start',
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: 'rgba(255, 92, 122, 0.4)',
    backgroundColor: 'rgba(255, 92, 122, 0.08)',
  },

  cancelWithdrawalText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '800',
  },

  footerSummary: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    marginTop: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  footerSummaryLabel: {
    color: colors.muted,
    fontSize: 12,
    flex: 1,
  },

  footerSummaryValue: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '900',
  },

  accountingNotice: {
    backgroundColor: 'rgba(88, 166, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(88, 166, 255, 0.2)',
    borderRadius: radii.md,
    padding: 14,
    marginTop: 12,
  },

  accountingNoticeTitle: {
    color: colors.info,
    fontSize: 12,
    fontWeight: '900',
    marginBottom: 5,
  },

  accountingNoticeText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },

  bottomSpacing: {
    height: 20,
  },

  modalOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },

  modalCard: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
    maxHeight: '94%',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 25,
  },

  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 17,
  },

  modalEyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 5,
  },

  modalTitle: {
    color: colors.text,
    fontSize: 23,
    fontWeight: '900',
  },

  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },

  closeButtonText: {
    color: colors.text,
    fontSize: 25,
    lineHeight: 27,
    fontWeight: '300',
  },

  availableBox: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: 14,
    marginBottom: 17,
  },

  availableLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 5,
  },

  availableAmount: {
    color: colors.success,
    fontSize: 25,
    fontWeight: '900',
  },

  inputLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 7,
    marginTop: 12,
  },

  inputWrapper: {
    height: 50,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    flexDirection: 'row',
    alignItems: 'center',
  },

  currencyPrefix: {
    color: colors.accent,
    fontSize: 17,
    fontWeight: '900',
    marginLeft: 14,
  },

  amountInput: {
    flex: 1,
    color: colors.text,
    fontSize: 17,
    fontWeight: '800',
    paddingHorizontal: 10,
    height: '100%',
  },

  inputHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 5,
  },

  methodRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },

  methodButton: {
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },

  methodButtonSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.overlay,
  },

  methodButtonText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
  },

  methodButtonTextSelected: {
    color: colors.accent,
  },

  textInput: {
    minHeight: 48,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    color: colors.text,
    paddingHorizontal: 13,
    fontSize: 13,
  },

  notesInput: {
    minHeight: 82,
    paddingTop: 12,
  },

  calculationCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginTop: 16,
  },

  calculationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },

  calculationLabel: {
    color: colors.muted,
    fontSize: 12,
  },

  calculationValue: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
  },

  feeValue: {
    color: colors.danger,
  },

  calculationDivider: {
    height: 1,
    backgroundColor: colors.line,
    marginVertical: 7,
  },

  netLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '900',
  },

  netAmount: {
    color: colors.success,
    fontSize: 17,
    fontWeight: '900',
  },

  modalNotice: {
    backgroundColor: 'rgba(88, 166, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(88, 166, 255, 0.2)',
    borderRadius: radii.sm,
    padding: 11,
    marginTop: 12,
  },

  modalNoticeText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
  },

  submitButton: {
    height: 50,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 15,
  },

  submitButtonText: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '900',
  },

  cancelButton: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 5,
  },

  cancelButtonText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
  },
});