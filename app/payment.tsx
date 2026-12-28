import { SkeletonScreen } from '@/components/Skeleton'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Alert } from '@/components/AppAlert'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useLocalSearchParams, useRouter } from 'expo-router'

import { supabase } from '@/lib/supabase'
import { photoBytes } from '@/lib/photoBytes'
import { friendlyError } from '@/lib/errors'
import { getPreciseCoords, type PreciseFix } from '@/lib/location'
import { checkPin } from '@/lib/pinCheck'
import { isNetworkError, useConnection } from '@/lib/connection'
import {
  BillRow,
  DEFAULT_PLANS,
  Plan,
  Submission,
  billWarning,
  billDates,
  BILL_SCHEDULE_STEPS,
  canPay,
  fetchBills,
  fetchPlans,
  fetchInstallFee,
  fetchSubmissions,
  mergeReceipts,
  isOpen,
  normalizeMobile,
  openBills,
  payableAmount,
  shiftDay,
  todayPH,
  totalBalance,
} from '@/lib/billing'
import { PayQrCard } from '@/components/GcashQrCard'
import { isQrMethod, QR_WALLETS, type QrMethod } from '@/lib/payQr'
import { colors, radii } from '@/constants/theme'
import { GlassCard } from '@/components/GlassCard'
import { InstallFeeDueCard } from '@/components/InstallFeeDueCard'
import { PAY_ALL, PayBillSheet, type PayPrefill } from '@/components/PayBillSheet'
import { ReceiptModal } from '@/components/ReceiptModal'
import { useLiveRefresh } from '@/lib/live'
import { ComparePlans } from '@/components/ComparePlans'
import { tourRef, tourScroll } from '@/lib/tour'
import { LocationSelector, SelectedLocation } from '@/components/LocationSelector'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { firstBillDate, isNewCustomer, planLabel } from '../lib/plans'
import { APP_NAME, useBusiness } from '@/lib/business'
import { lineMatch } from '../lib/currentLine'


// Lets the app tour scroll this screen to the element it points at.
const tourScrollRef = tourScroll('/payment')
type Client = {
  id: string
  customer_name: string | null
  plan_name: string | null
  area: string | null
  map_location: string | null
  account_status: string | null
  account_id: string | null
  installation_status: string | null
  install_date: string | null
  mobile_number: string | null
  disconnection_flag: boolean | null
}

type Payment = {
  id: string
  payment_id: string | null
  client_id: string | null
  receipt_number: string | null
  amount_paid: number | null
  payment_date: string | null
  payment_method: string | null
  service_request_id: string | null
  billing_id: string | null
}


type ServiceRequest = {
  id: string
  request_type: string
  requested_plan: string | null
  description: string | null
  status: string | null
  created_at: string
  requested_amount: number | null
  effective_at: string | null
  payment_mode: string | null
  payment_method: string | null
  payment_proof_path: string | null
}

function formatMoney(value: number | null | undefined) {
  const amount = Number(value || 0)

  return `\u20B1${amount.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatDate(value: string | null | undefined) {
  if (!value) {
    return '—'
  }

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return date.toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function normalizeStatus(value: string | null | undefined) {
  return String(value || '')
    .trim()
    .toLowerCase()
}

function getStatusColor(status: string | null | undefined) {
  const normalized = normalizeStatus(status)

  // Order matters: "unpaid" and "partially paid" both contain "paid".
  if (
    normalized.includes('overdue') ||
    normalized.includes('failed') ||
    normalized.includes('reject') ||
    normalized.includes('cancel')
  ) {
    return colors.danger
  }

  if (
    normalized.includes('unpaid') ||
    normalized.includes('partial') ||
    normalized.includes('pending') ||
    normalized.includes('process') ||
    normalized.includes('review')
  ) {
    return colors.medium
  }

  if (
    normalized.includes('paid') ||
    normalized.includes('complete') ||
    normalized.includes('success') ||
    normalized.includes('active') ||
    normalized.includes('approved')
  ) {
    return colors.success
  }

  return colors.info
}

function getRequestLabel(requestType: string | null | undefined) {
  switch (requestType) {
    case 'plan_change':
      return 'Plan Application'
    case 'new_service':
      return 'New Service'
    case 'repair':
      return 'Repair / Issue'
    case 'help':
      return 'Help'
    default:
      return requestType || 'Request'
  }
}

function EmptyRow({
  icon,
  title,
  description,
}: {
  icon: keyof typeof Ionicons.glyphMap
  title: string
  description: string
}) {
  return (
    <View style={styles.emptyRow}>
      <View style={styles.emptyIcon}>
        <Ionicons
          name={icon}
          size={22}
          color={colors.muted}
        />
      </View>

      <View style={styles.emptyContent}>
        <Text style={styles.emptyTitle}>
          {title}
        </Text>

        <Text style={styles.emptyDescription}>
          {description}
        </Text>
      </View>
    </View>
  )
}

export default function PaymentScreen() {
  const biz = useBusiness()
  const bizName = biz?.name ?? APP_NAME
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ section?: string; t?: string; pay?: string; receipt?: string }>()
  const scrollRef = React.useRef<ScrollView>(null)
  const scrollRefWithTour = React.useCallback((node: ScrollView | null) => {
    scrollRef.current = node
    tourScrollRef(node)
  }, [])
  const planSectionY = React.useRef(0)
  const billsSectionY = React.useRef(0)
  const sentSectionY = React.useRef(0)

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [submittingRequest, setSubmittingRequest] =
    useState(false)
  const [showGcashQr, setShowGcashQr] = useState(false)
  const [qrMethod, setQrMethod] = useState<QrMethod>('GCash')
  const [receiptFor, setReceiptFor] = useState<string | null>(null)
  const [gcashQrPurpose, setGcashQrPurpose] = useState<'balance' | 'plan'>('plan')
  const [gcashQrAmount, setGcashQrAmount] = useState(0)
  const [fullAddress, setFullAddress] = useState('')

  const [client, setClient] = useState<Client | null>(null)
  const [bills, setBills] = useState<BillRow[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS)
  const [plansAreLive, setPlansAreLive] = useState(false)
  const [liveInstallFee, setLiveInstallFee] = useState<number | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [requests, setRequests] = useState<ServiceRequest[]>(
    [],
  )

  // Paying a bill (opened from the balance card, a bill row or a rejected payment).
  const [payOpen, setPayOpen] = useState(false)
  const [payBillId, setPayBillId] = useState<string | null>(null)
  const [payPrefill, setPayPrefill] = useState<PayPrefill | null>(null)

  // Lists show the latest few; "Show all" reveals the rest.
  const [showAllBills, setShowAllBills] = useState(false)
  const [showAllPayments, setShowAllPayments] = useState(false)
  const [showAllSent, setShowAllSent] = useState(false)
  const [customPaymentDate, setCustomPaymentDate] = useState(false)

  const [selectedPlan, setSelectedPlan] =
    useState<string | null>(null)
  const [paymentMethod, setPaymentMethod] =
    useState<QrMethod | 'Bank Transfer' | 'Cash'>('GCash')
  const [bankAccountName, setBankAccountName] = useState('')
  const [bankAccountNumber, setBankAccountNumber] = useState('')
  const [paymentProofUri, setPaymentProofUri] = useState<string | null>(null)
  const [paymentProofName, setPaymentProofName] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [gcashMobile, setGcashMobile] = useState('')
  const [gcashMobileEdited, setGcashMobileEdited] = useState(false)
  const [bankName, setBankName] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayPH())

  const [errorMessage, setErrorMessage] = useState('')

  // Where the new plan gets installed: the customer's current location or another address.
  const [installChoice, setInstallChoice] = useState<'current' | 'other' | null>(null)
  const [otherLocation, setOtherLocation] = useState<SelectedLocation | null>(null)

  // The exact GPS pin of the place being installed (high accuracy, taken when
  // the customer picks "Use my current location").
  const [fix, setFix] = useState<PreciseFix | null>(null)
  const [locating, setLocating] = useState(false)

  async function captureLocation() {
    setLocating(true)
    setFix(null)
    const found = await getPreciseCoords()
    setFix(found)
    setLocating(false)

    if (!found) {
      Alert.alert(
        'Location needed',
        `We could not read your location. Turn on Location (GPS) and allow ${APP_NAME} to use it, then tap Refresh location.`,
      )
    } else if (found.accuracy > 50) {
      Alert.alert(
        'Weak GPS signal',
        `Your location is only accurate to about ${Math.round(found.accuracy)} m. Step outside or next to a window, then tap Refresh location for an exact pin.`,
      )
    } else {
      // Is the point inside the barangay on the account? A pin taken somewhere
      // else would send the technician to the wrong place.
      const check = await checkPin(found)
      if (check?.checked && !check.matches) {
        Alert.alert(
          'Are you at your address?',
          `Your GPS says ${check.foundBarangay || 'a different barangay'}, but your account is registered in another barangay. Only keep this pin if you are at the place where the internet will be installed.`,
          [
            { text: "No, I'll do it at home", style: 'cancel', onPress: () => setFix(null) },
            { text: 'Yes, pin here' },
          ],
        )
      }
    }
  }

  const loadPaymentData = useCallback(async () => {
    try {
      setErrorMessage('')

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser()

      if (authError) {
        throw authError
      }

      if (!user) {
        router.replace('/login')
        return
      }

      const { data: clientData, error: clientError } =
        await supabase
          .from('clients')
          .select(`
            id,
            customer_name,
            plan_name,
            area,
            map_location,
            account_status,
            account_id,
            installation_status,
            install_date,
            billing_day,
            mobile_number,
            disconnection_flag
          `)
          .match(await lineMatch(user.id)).limit(1)
          .maybeSingle()

      if (clientError) {
        throw clientError
      }

      setClient(clientData as Client | null)

      if (!clientData) {
        setBills([])
        setPayments([])
        setRequests([])
        setSubmissions([])
        return
      }

      const [
        billList,
        paymentsResult,
        requestsResult,
        submissionList,
        planList,
        feeNow,
      ] = await Promise.all([
        fetchBills(clientData.id),

        supabase
          .from('payments')
          .select(`
            id,
            payment_id,
            client_id,
            receipt_number,
            amount_paid,
            payment_date,
            payment_method,
            service_request_id,
            billing_id
          `)
          .eq('client_id', clientData.id)
          .order('payment_date', {
            ascending: false,
          }),

        supabase
          .from('service_requests')
          .select(`
            id,
            request_type,
            requested_plan,
            description,
            status,
            created_at,
            requested_amount,
            effective_at,
            payment_mode,
            payment_method,
            payment_proof_path
          `)
          .eq('client_id', clientData.id)
          .eq('request_type', 'plan_change')
          .order('created_at', {
            ascending: false,
          }),

        // The list of sent payments is a convenience; never block the screen on it.
        fetchSubmissions(clientData.id).catch(() => [] as Submission[]),

        fetchPlans(),

        fetchInstallFee(),
      ])

      if (paymentsResult.error) {
        throw paymentsResult.error
      }

      if (requestsResult.error) {
        throw requestsResult.error
      }

      setBills(billList)

      setPayments(
        (paymentsResult.data || []) as Payment[],
      )

      setRequests(
        (requestsResult.data || []) as ServiceRequest[],
      )

      setSubmissions(mergeReceipts(submissionList))
      setPlans(planList.plans)
      setPlansAreLive(planList.live)
      setLiveInstallFee(feeNow)

      // The complete address (purok, barangay, city, province, region) for the Account card.
      void (async () => {
        try {
          const { data: profileRow } = await supabase
            .from('user_profiles')
            .select('purok, barangay_code, city_municipality_code, province_code, region_code')
            .eq('user_id', user.id)
            .maybeSingle()
          if (!profileRow) return
          const codes = [profileRow.barangay_code, profileRow.city_municipality_code, profileRow.province_code, profileRow.region_code].filter(Boolean)
          const { data: places } = codes.length
            ? await supabase.from('ph_locations').select('code, name, location_type').in('code', codes)
            : { data: [] as { code: string; name: string; location_type: string }[] }
          const nameOf = (code: string | null, type: string) =>
            (places || []).find((row) => row.code === code && row.location_type === type)?.name || ''
          const parts = [
            profileRow.purok?.trim() ? `Purok ${profileRow.purok.trim().replace(/^purok\s*/i, '')}` : '',
            nameOf(profileRow.barangay_code, 'barangay'),
            nameOf(profileRow.city_municipality_code, 'city_municipality'),
            nameOf(profileRow.province_code, 'province'),
            nameOf(profileRow.region_code, 'region'),
          ].filter(Boolean)
          if (parts.length) setFullAddress(parts.join(', '))
        } catch {
          // The short address on the account is shown instead.
        }
      })()
    } catch (error: any) {
      console.error(
        'Payment data error:',
        error,
      )

      setErrorMessage(
        friendlyError(
          error,
          'Unable to load your payment information.',
        ),
      )
    }
  }, [router])

  useEffect(() => {
    let mounted = true

    async function initialize() {
      if (!mounted) {
        return
      }

      setLoading(true)

      await loadPaymentData()

      if (mounted) {
        setLoading(false)
      }
    }

    initialize()

    return () => {
      mounted = false
    }
  }, [loadPaymentData])

  async function handleRefresh() {
    setRefreshing(true)

    await loadPaymentData()

    setRefreshing(false)
  }

  // Bills still owing money, the one due soonest first.
  const unpaidBills = useMemo(() => openBills(bills), [bills])

  const currentBalance = useMemo(() => totalBalance(bills), [bills])

  // Money already sent to Accounting and waiting to be checked.
  const waitingAmount = useMemo(
    () => unpaidBills.reduce((total, bill) => total + bill.pending_review, 0),
    [unpaidBills],
  )

  const payableBills = useMemo(() => unpaidBills.filter(canPay), [unpaidBills])
  // With several open bills, "Pay now" pays the total with one receipt.
  const payNowTarget = payableBills.length > 1 ? PAY_ALL : payableBills[0]?.id ?? null

  // The way this customer paid last time, so a repeat payment is one tap.
  const lastWayToPay = useMemo(() => {
    const past = submissions.find(
      (entry) => !!entry.payment_method && /^(verified|approved|pending)/i.test(entry.status || ''),
    )
    if (!past) return null
    const detail = past.payment_method === 'GCash' ? past.gcash_mobile : past.bank_name
    return {
      prefill: { method: past.payment_method as PayPrefill['method'], mobile: past.gcash_mobile, bank: past.bank_name } as PayPrefill,
      label: `${past.payment_method}${detail ? ` ${detail}` : ''}`,
    }
  }, [submissions])

  const overdueBills = useMemo(
    () => unpaidBills.filter((bill) => bill.days_overdue > 0),
    [unpaidBills],
  )

  const nextDueBill = unpaidBills[0] || null

  function openPay(billId: string | null = null, prefill: PayPrefill | null = null) {
    setPayBillId(billId)
    setPayPrefill(prefill)
    setPayOpen(true)
  }

  const scheduledPlanRequests = useMemo(() => {
    return requests.filter((request) => {
      const status = normalizeStatus(request.status)
      return (
        status === 'awaiting approval' ||
        status === 'pending' ||
        status === 'processing' ||
        status === 'payment pending' ||
        status === 'scheduled' ||
        status === 'verified' ||
        status === 'paid'
      )
    })
  }, [requests])

  const pendingPlanRequest = scheduledPlanRequests[0] || null

  // A new customer pays only the one-time installation fee; the plan is billed
  // later on the fixed schedule, and no bills show until the installation is signed off.
  const newCustomer = isNewCustomer(client)
  const installFee = newCustomer ? (liveInstallFee ?? 0) : 0

  // Installed but the one-time installation fee is still unpaid (install request
  // left at "Installed - payment pending" — e.g. the first payment was withdrawn
  // or rejected). The new-customer payment form is hidden once the account is
  // active+installed, so this lets them re-pay the fee. See InstallFeeDueCard.
  const installPendingRequest = useMemo(
    () => requests.find((r) => (r.status || '').toLowerCase() === 'installed - payment pending') || null,
    [requests],
  )
  const installFeePaymentPending = useMemo(
    () =>
      !!installPendingRequest &&
      submissions.some((s) => s.service_request_id === installPendingRequest.id && s.status === 'Pending'),
    [installPendingRequest, submissions],
  )


  // The saved service address; empty when the account has none (the GPS pin is sent instead).
  const serviceLocation = client?.area?.trim() || client?.map_location?.trim() || ''

  // Default the GCash number to the mobile number already on the account.
  useEffect(() => {
    if (gcashMobileEdited) return
    const saved = normalizeMobile(client?.mobile_number)
    if (saved) setGcashMobile(saved)
  }, [client?.mobile_number, gcashMobileEdited])

  useEffect(() => {
    if (!selectedPlan) {
      setPaymentAmount('')
      return
    }

    const plan = plans.find(
      (item) => item.name === selectedPlan,
    )

    if (plan) {
      setPaymentAmount(String(newCustomer ? installFee : plan.price))
    }
  }, [selectedPlan, plans, installFee, newCustomer])

  function openGcashQr(amount: number, purpose: 'balance' | 'plan', method: QrMethod = 'GCash') {
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('No payment due', `There is no outstanding amount to pay with ${QR_WALLETS[method].label}.`)
      return
    }

    setQrMethod(method)
    setGcashQrAmount(amount)
    setGcashQrPurpose(purpose)
    setShowGcashQr(true)
  }

  async function choosePaymentProof() {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted) {
        Alert.alert(
          'Photo permission required',
          'Please allow photo access so you can attach your manual payment proof.',
        )
        return
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.8,
      })

      if (result.canceled || !result.assets?.[0]?.uri) return

      const asset = result.assets[0]
      setPaymentProofUri(asset.uri)
      setPaymentProofName(
        asset.fileName || `payment-proof-${Date.now()}.jpg`,
      )
    } catch (error) {
      console.error('Payment proof picker error:', error)
      Alert.alert('Unable to select proof', 'Please try selecting the image again.')
    }
  }

  async function uploadPaymentProof(userId: string) {
    if (!paymentProofUri) return null

    // Saved as a smaller JPEG; 1600 px keeps reference numbers readable.
    const arrayBuffer = await photoBytes(paymentProofUri, 1600, 0.7)
    const contentType = 'image/jpeg'
    const path = `${userId}/${client?.id || 'client'}/${Date.now()}-payment-proof.jpg`

    const { error } = await supabase.storage
      .from('payment-proofs')
      .upload(path, arrayBuffer, {
        contentType,
        upsert: false,
      })

    if (error) throw error
    return path
  }

  async function cancelScheduledPlan(request: ServiceRequest) {
    Alert.alert(
      'Withdraw application?',
      `This will withdraw your application for ${request.requested_plan || 'this plan'}. Your current plan will remain active.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase.rpc('cancel_scheduled_plan_change', {
                p_service_request_id: request.id,
              })
              if (error) throw error
              await loadPaymentData()
              Alert.alert('Application withdrawn', 'Your current plan remains active.')
            } catch (error: any) {
              Alert.alert('Unable to withdraw application', friendlyError(error, 'Please try again.'))
            }
          },
        },
      ],
    )
  }

  // Lets a customer take back a bill payment Accounting has not checked yet,
  // for example after a mistyped reference number or amount.
  function cancelBillPayment(entry: Submission) {
    Alert.alert(
      'Cancel this payment?',
      `Your ${formatMoney(entry.amount_claimed)} payment${entry.reference_number ? ` (Ref ${entry.reference_number})` : ''} will not be sent to Accounting. You can pay the bill again right after.`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel payment',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase.rpc('cancel_bill_payment', { p_submission_id: entry.id })
              if (error) throw error
              await loadPaymentData()
              Alert.alert('Payment cancelled', 'You can now send the payment again with the right details.')
            } catch (error: any) {
              Alert.alert('Unable to cancel', friendlyError(error, 'Please try again.'))
            }
          },
        },
      ],
    )
  }

  function requestPlanChange() {
    if (!selectedPlan) {
      Alert.alert('Select a plan', 'Please select a plan first.')
      return
    }

    if (!client) {
      Alert.alert('Account unavailable', 'Your customer account could not be loaded.')
      return
    }

    const plan = plans.find((item) => item.name === selectedPlan)
    if (!plan) {
      Alert.alert('Invalid plan', 'The selected plan is not available.')
      return
    }

    if (client.plan_name?.trim() && client.plan_name.trim() === plan.name) {
      Alert.alert('Same plan', 'This is already your current plan.')
      return
    }

    // Installed customers only ask; Accounting approves and it starts at the next billing.
    if (!newCustomer) {
      if (pendingPlanRequest) {
        Alert.alert('Request already sent', 'You already have a plan change waiting. Withdraw it first if you want a different plan.')
        return
      }
      const current = plans.find((item) => item.name === client.plan_name?.trim())
      const direction = current && plan.price < current.price ? 'downgrade' : 'upgrade'
      Alert.alert(
        `Request ${direction}`,
        `Ask to switch to ${planLabel(plan.name)} at ${formatMoney(plan.price)}/month? Nothing to pay now. Once Accounting approves, the new plan starts with your next bill. A bill that is already out stays at your current plan's price.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Send request', onPress: () => void sendPlanChangeRequest(plan) },
        ],
      )
      return
    }

    if (!installChoice) {
      Alert.alert('Installation location', 'Choose where to install: here, or another address.')
      return
    }

    if (installChoice === 'current' && (!fix || fix.accuracy > 100)) {
      Alert.alert(
        'Exact location needed',
        fix
          ? `Your GPS is only accurate to about ${Math.round(fix.accuracy)} m. Step outside or next to a window and tap Refresh location.`
          : 'Tap Refresh location so we can pin where the internet will be installed.',
      )
      return
    }

    if (installChoice === 'other' && !otherLocation?.complete) {
      Alert.alert('Installation address incomplete', 'Fill in the region, province, city and barangay.')
      return
    }

    if (installChoice === 'other' && !otherLocation?.purok) {
      Alert.alert('Purok required', 'Please enter the Purok for the installation address.')
      return
    }

    if (!paymentDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
      Alert.alert('Invalid date', 'Please enter the payment date as YYYY-MM-DD.')
      return
    }

    // Compared with today's date in the Philippines (what the server uses).
    if (Number.isNaN(new Date(`${paymentDate}T00:00:00`).getTime())) {
      Alert.alert('Invalid date', 'The payment date is not a valid date.')
      return
    }

    if (paymentDate > todayPH()) {
      Alert.alert('Invalid date', "The payment date can't be in the future.")
      return
    }

    if (paymentDate < shiftDay(todayPH(), -365)) {
      Alert.alert('Invalid date', 'The payment date is too far in the past. Please double-check it.')
      return
    }

    const cleanBankAccountNumber = bankAccountNumber.replace(/\D/g, '')

    if (paymentMethod === 'GCash' && !normalizeMobile(gcashMobile)) {
      Alert.alert('GCash number required', 'Enter the GCash number you paid from, like 09123456789.')
      return
    }

    if (isQrMethod(paymentMethod) && !paymentReference.trim()) {
      Alert.alert(`${QR_WALLETS[paymentMethod].label} reference required`, `Enter the reference number from your ${QR_WALLETS[paymentMethod].app} receipt.`)
      return
    }

    if (paymentMethod !== 'Bank Transfer' && !paymentProofUri) {
      Alert.alert(
        'Payment proof required',
        paymentMethod === 'Cash'
          ? 'Attach a photo of your cash payment so Accounting can check it.'
          : `Attach your ${isQrMethod(paymentMethod) ? QR_WALLETS[paymentMethod].app : 'payment'} receipt so Accounting can check it.`,
      )
      return
    }

    if (paymentMethod === 'Bank Transfer' && !paymentReference.trim()) {
      Alert.alert('Reference number required', 'Please enter the bank transfer reference number.')
      return
    }

    if (paymentMethod === 'Bank Transfer') {
      if (!bankName.trim()) {
        Alert.alert('Bank name required', 'Please enter the bank name.')
        return
      }
      if (!bankAccountName.trim()) {
        Alert.alert('Account name required', 'Please enter the bank account name.')
        return
      }
      if (!cleanBankAccountNumber) {
        Alert.alert('Account number required', 'Please enter the bank account number.')
        return
      }
      if (cleanBankAccountNumber.length < 8) {
        Alert.alert('Invalid account number', 'That account number looks too short. Please check it.')
        return
      }
    }

    Alert.alert(
      'Submit application',
      newCustomer
        ? `Send your GCash payment of ${formatMoney(installFee)} for the one-time installation fee? Your ${planLabel(plan.name)} plan (${formatMoney(plan.price)}/month) is billed after installation. Accounting confirms the payment, then your request goes to our technicians.`
        : `Apply for ${planLabel(plan.name)} at ${formatMoney(plan.price)}/month? Accounting will review your payment, then your plan is set up. Your current plan stays active until its billing period ends.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', onPress: () => void createPlanRequest(plan) },
      ],
    )
  }

  const { isOnline, recheck, reportNetworkFailure } = useConnection()

  // Reload by itself when the connection comes back.
  const wasOnline = React.useRef(true)
  useEffect(() => {
    if (isOnline && !wasOnline.current) void loadPaymentData()
    wasOnline.current = isOnline
  }, [isOnline, loadPaymentData])

  async function sendPlanChangeRequest(plan: Plan) {
    if (!isOnline || !(await recheck())) {
      Alert.alert('No internet connection', 'Please reconnect, then send your request again.')
      return
    }
    if (!client?.id) return
    setSubmittingRequest(true)
    try {
      const { error } = await supabase.rpc('request_plan_change', {
        p_client_id: client.id,
        p_requested_plan: plan.name,
      })
      if (error) throw error
      setSelectedPlan(null)
      await loadPaymentData()
      Alert.alert(
        'Request sent',
        `Accounting will review your request for ${planLabel(plan.name)}. You will get a notification when it is approved. Your current plan stays the same until then.`,
      )
    } catch (error) {
      if (isNetworkError(error)) reportNetworkFailure()
      Alert.alert('Could not send request', friendlyError(error, 'Please try again.'))
    } finally {
      setSubmittingRequest(false)
    }
  }

  async function createPlanRequest(plan: Plan) {
    // A payment submission must never be attempted offline.
    if (!isOnline || !(await recheck())) {
      Alert.alert('No internet connection', 'Please reconnect, then submit your payment again.')
      return
    }

    setSubmittingRequest(true)

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser()

      if (authError) throw authError
      if (!user) {
        router.replace('/login')
        return
      }

      if (!plansAreLive) {
        throw new Error('We could not load the current plan prices. Refresh the screen before submitting an application.')
      }

      const expected = newCustomer ? installFee : plan.price
      if (newCustomer && liveInstallFee === null) {
        throw new Error('We could not load the current installation fee. Refresh the screen and try again before paying.')
      }
      const amount = Number(paymentAmount || expected)
      if (!Number.isFinite(amount) || amount !== expected) {
        throw new Error(
          installFee > 0
            ? `The payment must be exactly ${formatMoney(expected)}, the one-time installation fee. Your plan is billed after installation.`
            : `The payment amount must be exactly ${formatMoney(expected)} for ${planLabel(plan.name)}.`,
        )
      }

      if (!paymentDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
        throw new Error('Please enter the payment date as YYYY-MM-DD.')
      }

      if (Number.isNaN(new Date(`${paymentDate}T00:00:00`).getTime())) {
        throw new Error('The payment date is not a valid date.')
      }

      if (paymentDate > todayPH()) {
        throw new Error('The payment date can\'t be in the future.')
      }

      if (paymentDate < shiftDay(todayPH(), -365)) {
        throw new Error('The payment date is too far in the past. Please double-check it.')
      }

      const cleanBankAccountNumber = bankAccountNumber.replace(/\D/g, '')

      if (paymentMethod === 'GCash' && !normalizeMobile(gcashMobile)) {
        throw new Error('Please enter the GCash mobile number you paid from.')
      }

      if (isQrMethod(paymentMethod) && !paymentReference.trim()) {
        throw new Error(`Please enter the ${QR_WALLETS[paymentMethod].label} transaction reference number after payment.`)
      }

      if (paymentMethod !== 'Bank Transfer' && !paymentProofUri) {
        throw new Error('Please upload your payment proof so Accounting can verify the transaction.')
      }

      if (paymentMethod === 'Bank Transfer' && !paymentReference.trim()) {
        throw new Error('Please enter the bank transfer reference number.')
      }

      if (paymentMethod === 'Bank Transfer') {
        if (!bankName.trim()) throw new Error('Please enter the bank name.')
        if (!bankAccountName.trim()) throw new Error('Please enter the bank account name.')
        if (!cleanBankAccountNumber) throw new Error('Please enter the bank account number.')
        if (cleanBankAccountNumber.length < 8) {
          throw new Error('That bank account number looks too short. Please double-check it.')
        }
      }

      if (!client?.id) throw new Error('Your customer account could not be loaded.')

      const proofPath = await uploadPaymentProof(user.id)

      // Where the installation will be: used to send the nearest technician.
      // Another address has no GPS point, so the phone's position is only
      // used when installing at the customer's current location.
      const coords = installChoice === 'current' ? fix : null

      const purchaseRpc = newCustomer ? 'submit_plan_purchase_v2' : 'submit_plan_purchase'
      const { data: newRequestId, error: rpcError } = await supabase.rpc(purchaseRpc, {
        p_client_id: client.id,
        p_requested_plan: plan.name,
        p_amount: amount,
        p_payment_mode: 'Manual',
        p_payment_method: paymentMethod,
        p_reference_number: paymentMethod !== 'Cash' ? (paymentReference.trim() || null) : null,
        p_bank_name: paymentMethod === 'Bank Transfer' ? (bankName.trim() || null) : null,
        p_bank_account_name: paymentMethod === 'Bank Transfer' ? (bankAccountName.trim() || null) : null,
        p_bank_account_number: paymentMethod === 'Bank Transfer' ? (cleanBankAccountNumber || null) : null,
        p_gcash_mobile: paymentMethod === 'GCash' ? normalizeMobile(gcashMobile) : null,
        p_payment_date: paymentDate,
        p_payment_proof_path: proofPath,
        p_replace_service_request_id: pendingPlanRequest?.id || null,
      })

      if (rpcError) throw rpcError

      if (newRequestId) {
        const installation =
          installChoice === 'other' && otherLocation
            ? {
                installation_location_type: 'other',
                installation_area: otherLocation.area,
                installation_region_code: otherLocation.regionCode,
                installation_province_code: otherLocation.provinceCode || null,
                installation_city_code: otherLocation.cityCode,
                installation_barangay_code: otherLocation.barangayCode,
                installation_purok: otherLocation.purok,
              }
            : {
                installation_location_type: 'current',
                installation_area: serviceLocation || null,
              }

        await supabase
          .from('service_requests')
          .update(installation)
          .eq('id', newRequestId as string)
      }

      if (coords) {
        if (newRequestId) {
          await supabase
            .from('service_requests')
            .update({ latitude: coords.latitude, longitude: coords.longitude })
            .eq('id', newRequestId as string)
        }

        await supabase
          .from('clients')
          .update({ latitude: coords.latitude, longitude: coords.longitude })
          .eq('id', client.id)
          .is('latitude', null)
      }

      setSelectedPlan(null)
      setInstallChoice(null)
      setOtherLocation(null)
      setFix(null)
      setPaymentReference('')
      setBankName('')
      setBankAccountName('')
      setBankAccountNumber('')
      setPaymentAmount('')
      setPaymentProofUri(null)
      setPaymentProofName('')
      setPaymentDate(todayPH())
      setCustomPaymentDate(false)

      await loadPaymentData()

      Alert.alert(
        newCustomer ? 'Request sent' : 'Application submitted',
        newCustomer
          ? 'Your GCash payment was sent. Accounting will confirm it, then your request goes to our technicians. Please wait a short while for a technician to accept it. We will notify you at every step, and you can follow it on your Home screen.'
          : `Your application for ${planLabel(plan.name)} was sent to Accounting for review. You can follow its status under Plan Applications below.`,
        newCustomer ? [{ text: 'OK', onPress: () => router.back() }] : undefined,
      )
    } catch (error: any) {
      console.error('Plan purchase error:', error)

      if (isNetworkError(error)) {
        reportNetworkFailure()
        Alert.alert(
          'Connection lost',
          'We could not confirm whether your payment details were saved. Check Payment History before submitting again.',
        )
        return
      }

      Alert.alert('Unable to submit payment', friendlyError(error, 'Unable to submit your plan and payment details.'))
    } finally {
      setSubmittingRequest(false)
    }
  }

  // Quick-action buttons open this screen already scrolled to their section.
  useEffect(() => {
    if (!params.section || loading) {
      return
    }

    const target =
      params.section === 'plan'
        ? planSectionY.current
        : params.section === 'bills'
          ? billsSectionY.current
          : params.section === 'sent'
            ? sentSectionY.current
            : 0

    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({
        y: Math.max(target - 8, 0),
        animated: true,
      })
    }, 250)

    return () => clearTimeout(timer)
  }, [params.section, params.t, loading])

  // Bills, payments and plan requests: show changes as they happen.
  useLiveRefresh(['billing', 'payments', 'payment_submissions', 'service_requests', 'clients'], loadPaymentData)

  // Arriving from a "Payment received" notification: show that receipt.
  useEffect(() => {
    if (params.receipt && !loading) setReceiptFor(params.receipt)
  }, [params.receipt, loading])

  // "Pay now" on Home opens the payment sheet for that bill straight away.
  const handledPay = React.useRef<string | null>(null)
  useEffect(() => {
    if (!params.pay || loading) {
      return
    }

    const key = `${params.pay}:${params.t ?? ''}`
    if (handledPay.current === key) {
      return
    }
    handledPay.current = key

    if (params.pay === PAY_ALL && payableBills.length > 1) {
      openPay(PAY_ALL)
      return
    }
    const bill = payableBills.find((item) => item.id === params.pay) ?? payableBills[0] ?? null
    if (bill) {
      openPay(bill.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.pay, params.t, loading, payableBills])

  // Wording for the plan-application payment date chips.
  const dateChips = [
    { label: 'Today', value: todayPH() },
    { label: 'Yesterday', value: shiftDay(todayPH(), -1) },
    { label: '2 days ago', value: shiftDay(todayPH(), -2) },
  ]

  function reapplyFor(request: ServiceRequest | undefined) {
    if (request?.requested_plan) {
      setSelectedPlan(request.requested_plan)
    }
    scrollRef.current?.scrollTo({ y: Math.max(planSectionY.current - 8, 0), animated: true })
  }

  if (loading) {
    return <SkeletonScreen variant="home" />
  }

  return (
    <View style={[styles.screen, { paddingBottom: insets.bottom }]}>
      <ScrollView
        ref={scrollRefWithTour}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.eyebrow}>
              CUSTOMER ACCOUNT
            </Text>

            <Text style={styles.title}>
              Payment
            </Text>

            <Text style={styles.subtitle}>
              Your bills, payments, and plan applications
            </Text>
          </View>

        </View>

        {errorMessage ? (
          <GlassCard style={styles.errorCard}>
            <View style={styles.errorRow}>
              <Ionicons
                name="alert-circle-outline"
                size={23}
                color={colors.danger}
              />

              <View style={styles.errorContent}>
                <Text style={styles.errorTitle}>
                  Unable to load some data
                </Text>

                <Text style={styles.errorText}>
                  {errorMessage}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={loadPaymentData}
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.retryButtonText}>
                Retry
              </Text>
            </Pressable>
          </GlassCard>
        ) : null}

        {client?.id && installPendingRequest && (installFeePaymentPending || (liveInstallFee ?? 0) > 0) ? (
          <InstallFeeDueCard
            clientId={client.id}
            fee={liveInstallFee ?? 0}
            pending={installFeePaymentPending}
            onPaid={loadPaymentData}
          />
        ) : null}

        {overdueBills.length > 0 || client?.disconnection_flag ? (
          <GlassCard style={styles.overdueCard}>
            <View style={styles.overdueRow}>
              <Ionicons
                name="warning-outline"
                size={23}
                color={colors.danger}
              />

              <View style={styles.overdueContent}>
                <Text style={styles.overdueTitle}>
                  {client?.disconnection_flag
                    ? 'Your service may be disconnected'
                    : overdueBills.length === 1
                      ? '1 bill is overdue'
                      : `${overdueBills.length} bills are overdue`}
                </Text>

                <Text style={styles.overdueText}>
                  {client?.disconnection_flag
                    ? 'Your account is flagged for unpaid bills. Pay now to keep your connection.'
                    : overdueBills[0]
                      ? `${overdueBills[0].bill_id || 'Your oldest bill'} is ${overdueBills[0].days_overdue} day${overdueBills[0].days_overdue === 1 ? '' : 's'} late. Pay it to avoid an interruption.`
                      : 'Please pay your overdue bill.'}
                </Text>
              </View>
            </View>

            {payableBills.length > 0 ? (
              <Pressable
                onPress={() => openPay(payNowTarget)}
                style={({ pressed }) => [styles.overduePay, pressed && styles.pressed]}
              >
                <Ionicons name="card" size={17} color={colors.bg} />
                <Text style={styles.overduePayText}>Pay now</Text>
              </Pressable>
            ) : (
              <Text style={styles.overdueWaiting}>
                Your payment is waiting for Accounting to check it.
              </Text>
            )}
          </GlassCard>
        ) : null}

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Account
            </Text>

            <Text style={styles.sectionSubtitle}>
              Your service account information
            </Text>
          </View>
        </View>

        <GlassCard style={styles.accountCard}>
          <View style={styles.accountTop}>
            <View style={styles.accountIcon}>
              <Ionicons
                name="wifi-outline"
                size={27}
                color={colors.accent}
              />
            </View>

            <View style={styles.accountMain}>
              <Text style={styles.customerName}>
                {client?.customer_name ||
                  'Customer'}
              </Text>

              <Text style={styles.accountIdLabel}>
                ACCOUNT ID
              </Text>

              <Text style={styles.accountId}>
                {client?.account_id ||
                  'Not assigned'}
              </Text>
            </View>

            <View
              style={[
                styles.statusBadge,
                {
                  borderColor:
                    getStatusColor(
                      client?.account_status,
                    ),
                },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor:
                      getStatusColor(
                        client?.account_status,
                      ),
                  },
                ]}
              />

              <Text
                style={[
                  styles.statusBadgeText,
                  {
                    color:
                      getStatusColor(
                        client?.account_status,
                      ),
                  },
                ]}
              >
                {client?.account_status ||
                  'Account'}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Ionicons
                name="location-outline"
                size={19}
                color={colors.accent}
              />
            </View>

            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>
                YOUR LOCATION
              </Text>

              <Text style={styles.infoValue}>
                {fullAddress ||
                  client?.area?.trim() ||
                  client?.map_location?.trim() ||
                  'No address on file'}
              </Text>
            </View>
          </View>

          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Ionicons
                name="construct-outline"
                size={19}
                color={colors.success}
              />
            </View>

            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>
                INSTALLATION
              </Text>

              <Text style={styles.infoValue}>
                {client?.installation_status ||
                  'Not set'}
              </Text>

              {client?.install_date ? (
                <Text style={styles.infoSubvalue}>
                  Installed{' '}
                  {formatDate(
                    client.install_date,
                  )}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Ionicons name="speedometer-outline" size={19} color={colors.accent} />
            </View>

            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>CURRENT PLAN</Text>

              <Text style={styles.infoValue}>
                {planLabel(client?.plan_name) || 'No plan selected'}
              </Text>

              <Text style={styles.infoSubvalue}>
                {!client?.plan_name
                  ? pendingPlanRequest
                    ? `Your application${pendingPlanRequest.requested_plan ? ` for ${planLabel(pendingPlanRequest.requested_plan)}` : ''} is waiting for Accounting.`
                    : 'Choose a plan below to apply.'
                  : 'Want a different plan? Choose one below.'}
              </Text>
            </View>
          </View>
        </GlassCard>

        <View
          style={styles.sectionHeader}
          onLayout={(event) => {
            planSectionY.current = event.nativeEvent.layout.y
          }}
        >
          <View>
            <Text style={styles.sectionTitle}>
              Apply for a Plan
            </Text>

            <Text style={styles.sectionSubtitle}>
              Choose a plan, pay, and send it
            </Text>
          </View>
        </View>

        <GlassCard style={styles.planCard}>
          <View style={styles.planHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.planHeaderTitle}>
                Available Plans
              </Text>

              <View style={styles.stepList}>
                {(newCustomer
                  ? ['Choose a plan', 'Pay and enter the details', 'Submit your application']
                  : ['Choose a new plan', 'Send the request (nothing to pay now)', 'It starts with your next bill once approved']
                ).map((step, index) => (
                  <View key={step} style={styles.stepRow}>
                    <View style={styles.stepNumber}>
                      <Text style={styles.stepNumberText}>{index + 1}</Text>
                    </View>
                    <Text style={styles.stepText}>{step}</Text>
                  </View>
                ))}
              </View>

              <Text style={styles.planHeaderText}>
                Accounting then checks and approves it.
              </Text>
            </View>

            <Pressable
              ref={tourRef('pay-compare')}
              onPress={() => setCompareOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Compare plans"
              style={({ pressed }) => [styles.compareButton, pressed && styles.pressed]}
            >
              <Ionicons name="git-compare-outline" size={16} color={colors.accent} />
              <Text style={styles.compareButtonText}>Compare</Text>
            </Pressable>

            <ComparePlans
              visible={compareOpen}
              plans={plans}
              currentPlan={client?.plan_name}
              showInstallFee={newCustomer}
              installFee={liveInstallFee}
              onClose={() => setCompareOpen(false)}
              onChoose={(name) => setSelectedPlan(name)}
            />
          </View>

          <View style={styles.planList}>
            {plans.map((plan) => {
              const selected =
                selectedPlan === plan.name

              const isCurrent =
                client?.plan_name?.trim() ===
                plan.name

              return (
                <Pressable
                  key={plan.name}
                  onPress={() =>
                    setSelectedPlan(plan.name)
                  }
                  disabled={submittingRequest}
                  style={({ pressed }) => [
                    styles.planOption,
                    selected &&
                      styles.planOptionSelected,
                    isCurrent &&
                      styles.planOptionCurrent,
                    pressed &&
                      styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.planRadio,
                      selected &&
                        styles.planRadioSelected,
                    ]}
                  >
                    {selected ? (
                      <View
                        style={
                          styles.planRadioInner
                        }
                      />
                    ) : null}
                  </View>

                  <View
                    style={
                      styles.planOptionContent
                    }
                  >
                    <View
                      style={
                        styles.planOptionTop
                      }
                    >
                      <Text
                        style={[
                          styles.planName,
                          selected &&
                            styles.planNameSelected,
                        ]}
                      >
                        {planLabel(plan.name)}
                      </Text>

                      {isCurrent ? (
                        <View
                          style={
                            styles.currentBadge
                          }
                        >
                          <Text
                            style={
                              styles.currentBadgeText
                            }
                          >
                            CURRENT
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <Text
                      style={styles.planDescription}
                    >
                      {plan.description}
                    </Text>

                    <Text
                      style={[
                        styles.planPrice,
                        selected &&
                          styles.planPriceSelected,
                      ]}
                    >
                      {formatMoney(plan.price)}
                      <Text
                        style={
                          styles.planPriceSuffix
                        }
                      >
                        {' '}
                        / month
                      </Text>
                    </Text>
                  </View>

                  {selected ? (
                    <Ionicons
                      name="checkmark-circle"
                      size={22}
                      color={colors.accent}
                    />
                  ) : null}
                </Pressable>
              )
            })}
          </View>

          {selectedPlan && newCustomer ? (
            <View style={styles.paymentBox}>
              <View style={styles.paymentBoxHeader}>
                <View style={styles.paymentBoxIcon}>
                  <Ionicons name="location-outline" size={21} color={colors.accent} />
                </View>
                <View style={styles.paymentBoxHeaderText}>
                  <Text style={styles.paymentBoxTitle}>Installation Location</Text>
                  <Text style={styles.paymentBoxSubtitle}>
                    Where should we install this plan?
                  </Text>
                </View>
              </View>

              {([
                { key: 'current', title: 'Use my current location', text: serviceLocation || "Your phone's GPS pin is sent with the request." },
                { key: 'other', title: 'Install at another location', text: 'Choose a different address' },
              ] as const).map((option) => (
                <Pressable
                  key={option.key}
                  onPress={() => {
                    setInstallChoice(option.key)
                    if (option.key === 'current' && !fix && !locating) void captureLocation()
                  }}
                  style={({ pressed }) => [
                    styles.paymentMethod,
                    { width: '100%', marginBottom: 8, justifyContent: 'flex-start' },
                    installChoice === option.key && styles.paymentMethodSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={installChoice === option.key ? 'radio-button-on' : 'radio-button-off'}
                    size={19}
                    color={installChoice === option.key ? colors.accent : colors.muted}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.paymentMethodText, installChoice === option.key && styles.paymentMethodTextSelected]}>
                      {option.title}
                    </Text>
                    <Text style={styles.proofHint}>{option.text}</Text>
                  </View>
                </Pressable>
              ))}

              {installChoice === 'current' ? (
                <View style={{ marginTop: 4 }}>
                  <Text style={styles.proofHint}>
                    Do this at the place where the internet will be installed. We pin your exact spot so the
                    technician can find you.
                  </Text>
                  <Text
                    style={[
                      styles.proofFileText,
                      { marginTop: 8 },
                      fix && fix.accuracy > 50 ? { color: colors.medium } : null,
                    ]}
                  >
                    {locating
                      ? 'Finding your exact location…'
                      : fix
                        ? `✓ Pin set (about ${Math.max(Math.round(fix.accuracy), 1)} m accurate)`
                        : 'Location not found yet'}
                  </Text>
                  <Pressable
                    onPress={() => void captureLocation()}
                    disabled={locating}
                    style={({ pressed }) => [
                      styles.proofButton,
                      { marginTop: 8 },
                      (pressed || locating) && styles.pressed,
                    ]}
                  >
                    <Ionicons name="locate-outline" size={18} color={colors.accent} />
                    <Text style={styles.proofButtonText}>{locating ? 'Locating…' : 'Refresh location'}</Text>
                  </Pressable>
                </View>
              ) : null}

              {installChoice === 'other' ? (
                <View style={{ marginTop: 6 }}>
                  <LocationSelector onChange={setOtherLocation} />
                </View>
              ) : null}
            </View>
          ) : null}

          {selectedPlan && newCustomer ? (
            <View style={styles.paymentBox}>
              <View style={styles.paymentBoxHeader}>
                <View style={styles.paymentBoxIcon}>
                  <Ionicons
                    name="card-outline"
                    size={21}
                    color={colors.accent}
                  />
                </View>
                <View style={styles.paymentBoxHeaderText}>
                  <Text style={styles.paymentBoxTitle}>
                    Payment Details
                  </Text>
                  <Text style={styles.paymentBoxSubtitle}>
                    Submit your payment information with the plan request.
                  </Text>
                </View>
              </View>

              {(() => {
                const chosen = plans.find((item) => item.name === selectedPlan)
                if (!chosen) return null
                return (
                  <View style={{ marginBottom: 8 }}>
                    <Text style={styles.proofHint}>
                      {planLabel(chosen.name)}: {formatMoney(chosen.price)}/month
                      {newCustomer ? ', billed after installation' : ''}
                    </Text>
                    <Text style={[styles.proofFileText, { marginTop: 4 }]}>
                      {!plansAreLive
                        ? 'Current plan prices could not be loaded. Refresh before submitting.'
                        : newCustomer
                          ? liveInstallFee === null
                            ? 'Current installation fee could not be loaded. Refresh before submitting.'
                            : `One-time installation fee to pay now: ${formatMoney(liveInstallFee)}`
                          : `Amount to pay now: ${formatMoney(chosen.price)}`}
                    </Text>
                  </View>
                )
              })()}

              <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
              <View style={styles.paymentMethodRow}>
                {(['GCash', 'Maya', 'GoTyme', 'BPI', 'Cash'] as const).map(method => (
                  <Pressable
                    key={method}
                    onPress={() => {
                      setPaymentMethod(method)
                    }}
                    style={({ pressed }) => [
                      styles.paymentMethod,
                      paymentMethod === method && styles.paymentMethodSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      name={
                        method === 'GCash'
                          ? 'phone-portrait-outline'
                          : method === 'Maya'
                            ? 'wallet-outline'
                            : method === 'GoTyme'
                              ? 'card-outline'
                              : method === 'BPI'
                                ? 'business-outline'
                                : 'cash-outline'
                      }
                      size={17}
                      color={paymentMethod === method ? colors.accent : colors.muted}
                    />
                    <Text
                      style={[
                        styles.paymentMethodText,
                        paymentMethod === method && styles.paymentMethodTextSelected,
                      ]}
                    >
                      {method}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {isQrMethod(paymentMethod) ? (
                <View style={styles.gcashPlanBox}>
                  <View style={styles.gcashPlanIcon}>
                    <Ionicons name="qr-code-outline" size={24} color={colors.accent} />
                  </View>
                  <View style={styles.gcashPlanContent}>
                    <Text style={styles.gcashPlanTitle}>Pay this plan with {QR_WALLETS[paymentMethod].label}</Text>
                    <Text style={styles.gcashPlanText}>Scan the official {bizName} {QR_WALLETS[paymentMethod].label} QR and pay exactly {formatMoney(Number(paymentAmount || 0))}.</Text>
                  </View>
                  <Pressable onPress={() => openGcashQr(Number(paymentAmount || 0), 'plan', paymentMethod)} style={({ pressed }) => [styles.gcashPayButton, pressed && styles.pressed]}>
                    <Ionicons name="qr-code" size={17} color={colors.bg} />
                    <Text style={styles.gcashPayButtonText}>Pay with {QR_WALLETS[paymentMethod].label}</Text>
                  </Pressable>
                </View>
              ) : null}

              {paymentMethod === 'GCash' ? (
                <>
                  <Text style={styles.fieldLabel}>YOUR GCASH NUMBER</Text>
                  <TextInput
                    value={gcashMobile}
                    onChangeText={(text) => {
                      setGcashMobileEdited(true)
                      setGcashMobile(text)
                    }}
                    placeholder="09XXXXXXXXX"
                    placeholderTextColor={colors.muted}
                    keyboardType="phone-pad"
                    maxLength={14}
                    style={styles.paymentTextInput}
                  />
                  <Text style={styles.proofHint}>
                    The GCash number you paid from. Change it if it is not this one.
                  </Text>
                </>
              ) : null}

              {paymentMethod === 'Bank Transfer' ? (
                <>
                  <Text style={styles.fieldLabel}>BANK NAME</Text>
                  <TextInput
                    value={bankName}
                    onChangeText={setBankName}
                    placeholder="e.g. BPI, BDO, Metrobank"
                    placeholderTextColor={colors.muted}
                    style={styles.paymentTextInput}
                    autoCapitalize="words"
                  />
                  <Text style={styles.fieldLabel}>ACCOUNT NAME</Text>
                  <TextInput
                    value={bankAccountName}
                    onChangeText={setBankAccountName}
                    placeholder="Name on bank account"
                    placeholderTextColor="#8FA8C2"
                    style={styles.paymentTextInput}
                    autoCapitalize="words"
                  />
                  <Text style={styles.fieldLabel}>ACCOUNT NUMBER</Text>
                  <TextInput
                    value={bankAccountNumber}
                    onChangeText={setBankAccountNumber}
                    placeholder="Bank account number"
                    placeholderTextColor="#8FA8C2"
                    keyboardType="number-pad"
                    style={styles.paymentTextInput}
                  />
                </>
              ) : null}

              {/* Cash is handed over in person: only the proof photo and the date are needed. */}
              {paymentMethod !== 'Cash' ? (
                <>
                  <Text style={styles.fieldLabel}>
                    {isQrMethod(paymentMethod) ? `${QR_WALLETS[paymentMethod].label.toUpperCase()} REFERENCE (AFTER PAYMENT)` : 'REFERENCE NUMBER'}
                  </Text>
                  <TextInput
                    value={paymentReference}
                    onChangeText={setPaymentReference}
                    placeholder={
                      isQrMethod(paymentMethod)
                        ? `Enter the ${QR_WALLETS[paymentMethod].label} reference after paying`
                        : 'Bank transfer reference number'
                    }
                    placeholderTextColor={colors.muted}
                    style={styles.paymentTextInput}
                    autoCapitalize="characters"
                  />
                </>
              ) : null}

              <Text style={styles.fieldLabel}>WHEN DID YOU PAY?</Text>
              <View style={styles.paymentMethodRow}>
                {dateChips.map((chip) => {
                  const on = !customPaymentDate && paymentDate === chip.value
                  return (
                    <Pressable
                      key={chip.label}
                      onPress={() => {
                        setPaymentDate(chip.value)
                        setCustomPaymentDate(false)
                      }}
                      style={({ pressed }) => [
                        styles.paymentMethod,
                        on && styles.paymentMethodSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.paymentMethodText, { marginLeft: 0 }, on && styles.paymentMethodTextSelected]}>
                        {chip.label}
                      </Text>
                    </Pressable>
                  )
                })}
                <Pressable
                  onPress={() => setCustomPaymentDate(true)}
                  style={({ pressed }) => [
                    styles.paymentMethod,
                    customPaymentDate && styles.paymentMethodSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.paymentMethodText, { marginLeft: 0 }, customPaymentDate && styles.paymentMethodTextSelected]}>
                    Other date
                  </Text>
                </Pressable>
              </View>
              {customPaymentDate ? (
                <TextInput
                  value={paymentDate}
                  onChangeText={setPaymentDate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={colors.muted}
                  style={styles.paymentTextInput}
                  keyboardType="numbers-and-punctuation"
                  maxLength={10}
                />
              ) : (
                <Text style={styles.proofHint}>{formatDate(paymentDate)}</Text>
              )}

              {paymentMethod === 'GCash' || paymentMethod === 'Bank Transfer' || paymentMethod === 'Cash' ? (
                <View style={styles.proofSection}>
                  <Text style={styles.fieldLabel}>TRANSACTION PROOF *</Text>
                  <Pressable onPress={choosePaymentProof} style={({ pressed }) => [styles.proofButton, pressed && styles.pressed]}>
                    <Ionicons name="cloud-upload-outline" size={19} color={colors.accent} />
                    <Text style={styles.proofButtonText}>
                      {paymentProofUri ? 'Replace payment proof' : 'Upload payment proof'}
                    </Text>
                  </Pressable>
                  {paymentProofName ? (
                    <Text style={styles.proofFileText}>✓ {paymentProofName}</Text>
                  ) : (
                    <Text style={styles.proofHint}>Upload the GCash or bank receipt so Accounting can verify the payment before it is posted.</Text>
                  )}
                </View>
              ) : null}

              <View style={styles.verificationNotice}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={18}
                  color={colors.info}
                />
                <Text style={styles.verificationText}>
                  Accounting checks your payment first. Once it is verified, your new plan starts after the current one ends.
                </Text>
              </View>
            </View>
          ) : null}

          {pendingPlanRequest ? (
            <View style={styles.scheduledChangeCard}>
              <View style={styles.scheduledChangeHeader}>
                <Ionicons name="calendar-outline" size={20} color={colors.accent} />
                <Text style={styles.scheduledChangeTitle}>
                  {normalizeStatus(pendingPlanRequest.status) === 'scheduled'
                    ? 'APPROVED'
                    : normalizeStatus(pendingPlanRequest.status) === 'awaiting approval'
                      ? 'WAITING FOR APPROVAL'
                      : 'APPLICATION UNDER REVIEW'}
                </Text>
              </View>
              <Text style={styles.scheduledChangePlan}>
                {pendingPlanRequest.requested_plan || 'Plan application'}
              </Text>
              <Text style={styles.scheduledChangeText}>
                {normalizeStatus(pendingPlanRequest.status) === 'scheduled'
                  ? 'Your new plan starts with your next bill. Your current plan stays active until then.'
                  : normalizeStatus(pendingPlanRequest.status) === 'awaiting approval'
                    ? 'Accounting is reviewing your request. Nothing to pay now; your current plan stays active.'
                    : 'Accounting is checking your payment. Your current plan stays active meanwhile.'}
              </Text>
              {pendingPlanRequest.effective_at ? (
                <Text style={styles.scheduledChangeDate}>Starts {formatDate(pendingPlanRequest.effective_at)}</Text>
              ) : null}
              <View style={styles.scheduledActions}>
                <Pressable onPress={() => void cancelScheduledPlan(pendingPlanRequest)} style={({ pressed }) => [styles.dangerAction, pressed && styles.pressed]}>
                  <Ionicons name="close-circle-outline" size={17} color={colors.danger} />
                  <Text style={styles.dangerActionText}>{newCustomer ? 'Withdraw application' : 'Withdraw request'}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          <Pressable
            onPress={requestPlanChange}
            disabled={submittingRequest || !selectedPlan}
            style={({ pressed }) => [
              styles.primaryButton,
              (submittingRequest || !selectedPlan) &&
                styles.disabledButton,
              pressed && styles.pressed,
            ]}
          >
            {submittingRequest ? (
              <ActivityIndicator
                size="small"
                color={colors.bg}
              />
            ) : (
              <Ionicons
                name="calendar-outline"
                size={19}
                color={colors.bg}
              />
            )}

            <Text style={styles.primaryButtonText}>
              {submittingRequest ? 'Submitting...' : newCustomer ? 'Submit Application' : 'Request plan change'}
            </Text>
          </Pressable>
        </GlassCard>

        {newCustomer ? (
          <GlassCard style={styles.listCard}>
            <EmptyRow
              icon="lock-closed-outline"
              title="Bills unlock after installation"
              description="Once the technician finishes and you sign (on the spot or in this app), your balance, bills and payments show here. Follow your request on the Home screen."
            />
          </GlassCard>
        ) : (
        <>
        <View
          style={styles.sectionHeader}
          onLayout={(event) => {
            billsSectionY.current = event.nativeEvent.layout.y
          }}
        >
          <View>
            <Text style={styles.sectionTitle}>
              Balance
            </Text>

            <Text style={styles.sectionSubtitle}>
              What you still owe on your bills
            </Text>
          </View>
        </View>

        <GlassCard style={styles.balanceCard}>
          <View style={styles.balanceRow}>
          <View style={styles.balanceIcon}>
            <Ionicons
              name="wallet-outline"
              size={27}
              color={
                currentBalance > 0
                  ? colors.medium
                  : colors.success
              }
            />
          </View>

          <View style={styles.balanceContent}>
            <Text style={styles.balanceLabel}>
              YOU OWE
            </Text>

            <Text style={styles.balanceAmount}>
              {formatMoney(currentBalance)}
            </Text>

            <Text style={styles.balanceHint}>
              {nextDueBill
                ? `Next due ${formatDate(nextDueBill.due_date)}`
                : bills.length > 0
                  ? 'All your bills are paid'
                  : !client?.plan_name?.trim()
                    ? 'No plan yet. Choose one above.'
                    : firstBillDate(client)
                      ? `Monthly billing starts ${formatDate(firstBillDate(client))}`
                      : 'No bills yet'}
            </Text>

            {waitingAmount > 0 ? (
              <Text style={styles.balanceWaiting}>
                {formatMoney(waitingAmount)} is waiting for Accounting to check
              </Text>
            ) : null}
          </View>

          {payableBills.length > 0 ? (
            <Pressable
              onPress={() => openPay(payNowTarget)}
              accessibilityRole="button"
              accessibilityLabel="Pay your bill"
              style={({ pressed }) => [styles.balancePayButton, pressed && styles.pressed]}
            >
              <Ionicons name="card" size={18} color={colors.bg} />
              <Text style={styles.balancePayButtonText}>Pay now</Text>
            </Pressable>
          ) : null}
          </View>

          {payableBills.length > 0 && lastWayToPay ? (
            <Pressable
              onPress={() => openPay(payNowTarget, lastWayToPay.prefill)}
              accessibilityRole="button"
              accessibilityLabel={`Pay again with ${lastWayToPay.label}`}
              style={({ pressed }) => [styles.repeatPay, pressed && styles.pressed]}
            >
              <Ionicons name="repeat-outline" size={16} color={colors.accent} />
              <Text style={styles.repeatPayText} numberOfLines={1}>
                Pay like last time ({lastWayToPay.label})
              </Text>
            </Pressable>
          ) : null}
        </GlassCard>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Bills
            </Text>

            <Text style={styles.sectionSubtitle}>
              {bills.length > 0
                ? `${unpaidBills.length} unpaid · ${bills.length} in total`
                : 'Your monthly bills'}
            </Text>
          </View>
        </View>

        <GlassCard style={styles.listCard}>
          <View style={{ padding: 14, gap: 4 }}>
            <Text style={styles.listTitle}>When to pay</Text>
            {BILL_SCHEDULE_STEPS.map((step, i) => (
              <Text key={step} style={styles.listSubtitle}>
                {i + 1}. {step}
              </Text>
            ))}
          </View>
          {bills.length === 0 ? (
            <EmptyRow
              icon="receipt-outline"
              title="No billing records"
              description="Your first bill appears here after your installation. It is for the month you were installed, due on its last day."
            />
          ) : (
            (showAllBills ? bills : bills.slice(0, 5)).map((bill, index, list) => (
              <View
                key={bill.id}
                style={[
                  styles.billRow,
                  index === list.length - 1 && bills.length <= 5 && styles.lastListRow,
                ]}
              >
                <View style={styles.billTop}>
                  <View style={styles.listIcon}>
                    <Ionicons
                      name="receipt-outline"
                      size={20}
                      color={colors.accent}
                    />
                  </View>

                  <View style={styles.listMain}>
                    <Text style={styles.listTitle}>
                      {bill.bill_id ||
                        'Monthly bill'}
                    </Text>

                    <Text style={styles.listSubtitle}>
                      {bill.bill_date && bill.due_date
                        ? `${formatDate(bill.bill_date)} – ${formatDate(bill.due_date)}`
                        : bill.bill_type || 'Monthly bill'}
                      {'\n'}
                      {billDates(bill) ?? `Due ${formatDate(bill.due_date)}`}
                    </Text>
                    {billWarning(bill) ? (
                      <Text style={[styles.listSubtitle, { color: colors.warning, marginTop: 4 }]}>
                        {billWarning(bill)}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.listRight}>
                    <Text style={styles.amountText}>
                      {formatMoney(bill.closed ? bill.amount : bill.balance > 0 ? bill.balance : bill.amount)}
                    </Text>

                    <Text
                      style={[
                        styles.listStatus,
                        { color: getStatusColor(bill.status) },
                      ]}
                    >
                      {bill.status === 'Overdue' && bill.days_overdue > 0
                        ? `Overdue · ${bill.days_overdue}d`
                        : bill.status}
                    </Text>
                  </View>
                </View>

                {bill.paid > 0 && bill.balance > 0 ? (
                  <Text style={styles.billNote}>
                    {formatMoney(bill.paid)} paid of {formatMoney(bill.amount)} {'·'} {formatMoney(bill.balance)} left
                  </Text>
                ) : null}

                {bill.pending_review > 0 ? (
                  <View style={styles.billWaiting}>
                    <Ionicons name="hourglass-outline" size={14} color={colors.medium} />
                    <Text style={styles.billWaitingText}>
                      {formatMoney(bill.pending_review)} sent {'·'} waiting for Accounting
                    </Text>
                  </View>
                ) : null}

                {canPay(bill) ? (
                  <Pressable
                    onPress={() => openPay(bill.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Pay bill ${bill.bill_id || ''}`}
                    style={({ pressed }) => [styles.billPay, pressed && styles.pressed]}
                  >
                    <Ionicons name="card-outline" size={16} color={colors.accent} />
                    <Text style={styles.billPayText}>
                      Pay {formatMoney(payableAmount(bill))}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ))
          )}

          {bills.length > 5 ? (
            <Pressable
              onPress={() => setShowAllBills((value) => !value)}
              style={({ pressed }) => [styles.showAll, pressed && styles.pressed]}
            >
              <Text style={styles.showAllText}>
                {showAllBills ? 'Show fewer bills' : `Show all ${bills.length} bills`}
              </Text>
            </Pressable>
          ) : null}
        </GlassCard>
        </>
        )}

        <View
          style={styles.sectionHeader}
          onLayout={(event) => {
            sentSectionY.current = event.nativeEvent.layout.y
          }}
        >
          <View>
            <Text style={styles.sectionTitle}>
              Sent to Accounting
            </Text>

            <Text style={styles.sectionSubtitle}>
              Payments you sent, and whether they were accepted
            </Text>
          </View>
        </View>

        <GlassCard style={styles.listCard}>
          {submissions.length === 0 ? (
            <EmptyRow
              icon="paper-plane-outline"
              title="Nothing sent yet"
              description="When you pay a bill or a plan, it shows here until Accounting verifies it."
            />
          ) : (
            (showAllSent ? submissions : submissions.slice(0, 5)).map((entry, index, list) => {
              const bucket = /reject|declin|cancel/i.test(entry.status)
                ? 'rejected'
                : /verif|approv/i.test(entry.status)
                  ? 'verified'
                  : 'pending'
              const bill = entry.billing_id ? bills.find((item) => item.id === entry.billing_id) : undefined
              const request = entry.service_request_id
                ? requests.find((item) => item.id === entry.service_request_id)
                : undefined
              const withdrawn = entry.reject_reason === 'Withdrawn by customer'
              const cancelled = /cancel/i.test(entry.status)
              const tone = bucket === 'verified' ? colors.success : bucket === 'rejected' ? colors.danger : colors.medium

              return (
                <View
                  key={entry.id}
                  style={[
                    styles.billRow,
                    index === list.length - 1 && submissions.length <= 5 && styles.lastListRow,
                  ]}
                >
                  <View style={styles.billTop}>
                    <View style={styles.listIcon}>
                      <Ionicons
                        name={
                          bucket === 'verified'
                            ? 'checkmark-done-circle-outline'
                            : bucket === 'rejected'
                              ? 'close-circle-outline'
                              : 'hourglass-outline'
                        }
                        size={20}
                        color={tone}
                      />
                    </View>

                    <View style={styles.listMain}>
                      <Text style={styles.listTitle}>
                        {formatMoney(entry.amount_claimed)} {'·'} {entry.payment_method}
                      </Text>

                      <Text style={styles.listSubtitle}>
                        {(entry.billing_ids?.length ?? 0) > 1
                          ? `One receipt for ${entry.billing_ids!.length} bills: ${entry
                              .billing_ids!.map((id) => bills.find((item) => item.id === id)?.bill_id || 'bill')
                              .join(', ')}`
                          : entry.billing_id
                          ? `Bill ${bill?.bill_id || ''}`.trim()
                          : request?.requested_plan
                            ? `Plan ${request.requested_plan}`
                            : 'Plan application'}
                        {entry.reference_number ? ` · Ref ${entry.reference_number}` : ''}
                        {'\n'}
                        Sent {formatDate(entry.created_at)}
                      </Text>
                    </View>

                    <Text style={[styles.listStatus, { color: tone, marginTop: 0 }]}>
                      {bucket === 'verified'
                        ? 'Verified'
                        : bucket === 'rejected'
                          ? withdrawn
                            ? 'Withdrawn'
                            : cancelled
                              ? 'Cancelled'
                            : 'Not accepted'
                          : 'Waiting'}
                    </Text>
                  </View>

                  {bucket === 'pending' && entry.billing_id ? (
                    <Pressable
                      onPress={() => cancelBillPayment(entry)}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.dangerAction, { marginTop: 10, alignSelf: 'flex-start', paddingHorizontal: 14 }, pressed && styles.pressed]}
                    >
                      <Text style={styles.dangerActionText}>Cancel this payment</Text>
                    </Pressable>
                  ) : null}

                  {bucket === 'rejected' && !withdrawn && !cancelled ? (
                    <View style={styles.rejectBox}>
                      <Text style={styles.rejectText}>
                        {entry.reject_reason
                          ? `Reason: ${entry.reject_reason}`
                          : 'Accounting could not verify this payment.'}
                        {entry.reject_note ? `\n${entry.reject_note}` : ''}
                      </Text>

                      {entry.billing_id && bill && canPay(bill) ? (
                        <Pressable
                          onPress={() =>
                            openPay((entry.billing_ids?.length ?? 0) > 1 && payableBills.length > 1 ? PAY_ALL : bill.id, {
                              method: entry.payment_method as PayPrefill['method'],
                              mobile: entry.gcash_mobile,
                              bank: entry.bank_name,
                            })
                          }
                          style={({ pressed }) => [styles.billPay, pressed && styles.pressed]}
                        >
                          <Ionicons name="refresh-outline" size={16} color={colors.accent} />
                          <Text style={styles.billPayText}>Pay again</Text>
                        </Pressable>
                      ) : null}

                      {!entry.billing_id && !pendingPlanRequest ? (
                        <Pressable
                          onPress={() => reapplyFor(request)}
                          style={({ pressed }) => [styles.billPay, pressed && styles.pressed]}
                        >
                          <Ionicons name="refresh-outline" size={16} color={colors.accent} />
                          <Text style={styles.billPayText}>Apply again</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )
            })
          )}

          {submissions.length > 5 ? (
            <Pressable
              onPress={() => setShowAllSent((value) => !value)}
              style={({ pressed }) => [styles.showAll, pressed && styles.pressed]}
            >
              <Text style={styles.showAllText}>
                {showAllSent ? 'Show fewer' : `Show all ${submissions.length}`}
              </Text>
            </Pressable>
          ) : null}
        </GlassCard>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Payment History
            </Text>

            <Text style={styles.sectionSubtitle}>
              Recently recorded payments
            </Text>
          </View>
        </View>

        <GlassCard style={styles.listCard}>
          {payments.length === 0 ? (
            <EmptyRow
              icon="card-outline"
              title="No payments recorded"
              description="Payment records will appear here after accounting records a payment."
            />
          ) : (
            (showAllPayments ? payments : payments.slice(0, 5)).map((payment, index, list) => {
              const paidBill = payment.billing_id
                ? bills.find((item) => item.id === payment.billing_id)
                : undefined

              return (
                <Pressable
                  key={payment.id}
                  onPress={() => setReceiptFor(payment.id)}
                  accessibilityRole="button"
                  accessibilityLabel="View receipt"
                  style={({ pressed }) => [
                    pressed && styles.pressed,
                    styles.listRow,
                    index === list.length - 1 &&
                      payments.length <= 5 &&
                      styles.lastListRow,
                  ]}
                >
                  <View style={styles.listIcon}>
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={20}
                      color={colors.success}
                    />
                  </View>

                  <View style={styles.listMain}>
                    <Text style={styles.listTitle}>
                      {payment.payment_method ||
                        'Payment'}
                      {paidBill?.bill_id ? ` · ${paidBill.bill_id}` : ''}
                    </Text>

                    <Text
                      style={styles.listSubtitle}
                    >
                      {payment.receipt_number ||
                        payment.payment_id ||
                        'Payment record'}
                      {' • '}
                      {formatDate(
                        payment.payment_date,
                      )}
                    </Text>
                  </View>

                  <Text style={styles.amountText}>
                    {formatMoney(
                      payment.amount_paid,
                    )}
                  </Text>
                </Pressable>
              )
            })
          )}

          {payments.length > 5 ? (
            <Pressable
              onPress={() => setShowAllPayments((value) => !value)}
              style={({ pressed }) => [styles.showAll, pressed && styles.pressed]}
            >
              <Text style={styles.showAllText}>
                {showAllPayments ? 'Show fewer payments' : `Show all ${payments.length} payments`}
              </Text>
            </Pressable>
          ) : null}
        </GlassCard>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>
              Plan Applications
            </Text>

            <Text style={styles.sectionSubtitle}>
              Your applications and their status
            </Text>
          </View>
        </View>

        <GlassCard style={styles.listCard}>
          {requests.length === 0 ? (
            <EmptyRow
              icon="document-text-outline"
              title="No applications yet"
              description="Plans you apply for will appear here."
            />
          ) : (
            requests
              .slice(0, 5)
              .map((request, index) => (
                <View
                  key={request.id}
                  style={[
                    styles.requestRow,
                    index ===
                      Math.min(
                        requests.length,
                        5,
                      ) -
                        1 &&
                      styles.lastListRow,
                  ]}
                >
                  <View style={styles.requestIcon}>
                    <Ionicons
                      name="swap-horizontal-outline"
                      size={20}
                      color={colors.accent}
                    />
                  </View>

                  <View
                    style={styles.requestMain}
                  >
                    <Text
                      style={styles.requestTitle}
                    >
                      {getRequestLabel(
                        request.request_type,
                      )}
                    </Text>

                    <Text
                      style={styles.requestSubtitle}
                    >
                      {request.requested_plan ||
                        'Plan not specified'}
                    </Text>

                    <Text
                      style={styles.requestDate}
                    >
                      {formatDate(
                        request.created_at,
                      )}
                    </Text>

                    {(() => {
                      // Why Accounting turned this application down, if they did.
                      const refused = submissions.find(
                        (entry) =>
                          entry.service_request_id === request.id &&
                          /reject|declin/i.test(entry.status) &&
                          entry.reject_reason &&
                          entry.reject_reason !== 'Withdrawn by customer',
                      )
                      return refused ? (
                        <Text style={styles.requestReason}>
                          Reason: {refused.reject_reason}
                          {refused.reject_note ? ` – ${refused.reject_note}` : ''}
                        </Text>
                      ) : null
                    })()}
                  </View>

                  <Text
                    style={[
                      styles.requestStatus,
                      {
                        color:
                          getStatusColor(
                            request.status,
                          ),
                      },
                    ]}
                  >
                    {request.status ||
                      'Pending'}
                  </Text>
                </View>
              ))
          )}
        </GlassCard>

        <PayBillSheet
          visible={payOpen}
          bills={bills}
          initialBillId={payBillId}
          clientId={client?.id || ''}
          accountMobile={client?.mobile_number || null}
          prefill={payPrefill}
          onClose={() => setPayOpen(false)}
          onSubmitted={() => void loadPaymentData()}
        />

        <Modal
          visible={showGcashQr}
          transparent
          animationType="fade"
          onRequestClose={() => setShowGcashQr(false)}
        >
          <View style={styles.qrModalBackdrop}>
            <ScrollView style={{ maxHeight: '100%' }} contentContainerStyle={styles.qrModalCard} showsVerticalScrollIndicator={false}>
              <View style={styles.qrModalHeader}>
                <View style={styles.qrModalIcon}>
                  <Ionicons name="logo-usd" size={22} color={colors.accent} />
                </View>
                <View style={styles.qrModalHeaderText}>
                  <Text style={styles.qrModalTitle}>Pay with {QR_WALLETS[qrMethod].label}</Text>
                  <Text style={styles.qrModalSubtitle}>{bizName} Business Payment</Text>
                </View>
                <Pressable onPress={() => setShowGcashQr(false)} style={styles.qrCloseButton}>
                  <Ionicons name="close" size={21} color={colors.muted} />
                </Pressable>
              </View>

              <View style={styles.qrAmountCard}>
                <Text style={styles.qrAmountLabel}>{gcashQrPurpose === 'balance' ? 'BALANCE TO PAY' : 'PLAN CHANGE TO PAY'}</Text>
                <Text style={styles.qrAmount}>{formatMoney(gcashQrAmount)}</Text>
              </View>

              <PayQrCard method={qrMethod} />

              <Pressable onPress={() => { setShowGcashQr(false); setPaymentMethod(qrMethod); }} style={({ pressed }) => [styles.paidButton, pressed && styles.pressed]}>
                <Ionicons name="checkmark-circle-outline" size={18} color={colors.accent} />
                <Text style={styles.paidButtonText}>I've Completed the {QR_WALLETS[qrMethod].label} Payment</Text>
              </Pressable>

              <Text style={styles.qrSecurityText}>Payment is only recorded as paid after Accounting verifies the {QR_WALLETS[qrMethod].label} transaction. Do not upload a fake receipt or mark a bill paid yourself.</Text>
            </ScrollView>
          </View>
        </Modal>

        <ReceiptModal paymentUuid={receiptFor} onClose={() => setReceiptFor(null)} />

        <View style={styles.bottomSpace} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },

  scroll: {
    flex: 1,
  },

  content: {
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 30,
  },

  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    paddingHorizontal: 30,
  },

  loadingText: {
    marginTop: 14,
    color: colors.muted,
    fontSize: 14,
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },

  headerText: {
    flex: 1,
  },

  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 5,
  },

  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
  },

  subtitle: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 4,
  },

  headerButton: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },

  errorCard: {
    padding: 16,
    marginBottom: 20,
    borderColor:
      'rgba(255, 92, 122, 0.35)',
  },

  errorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },

  errorContent: {
    flex: 1,
    marginLeft: 12,
  },

  errorTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },

  errorText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },

  retryButton: {
    alignSelf: 'flex-start',
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radii.sm,
    backgroundColor: colors.cardLight,
    borderWidth: 1,
    borderColor: colors.border,
  },

  retryButtonText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },

  sectionHeader: {
    marginTop: 8,
    marginBottom: 10,
  },

  sectionTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
  },

  sectionSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
    lineHeight: 17,
  },

  accountCard: {
    padding: 17,
    marginBottom: 18,
  },

  accountTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  accountIcon: {
    width: 50,
    height: 50,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
  },

  accountMain: {
    flex: 1,
    marginLeft: 13,
  },

  customerName: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '800',
  },

  accountIdLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginTop: 5,
  },

  accountId: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },

  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radii.round,
    borderWidth: 1,
    backgroundColor: colors.input,
  },

  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },

  statusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
  },

  divider: {
    height: 1,
    backgroundColor: colors.line,
    marginVertical: 15,
  },

  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 20,
  },

  infoIcon: {
    width: 34,
    height: 34,
    borderRadius: radii.sm,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  infoContent: {
    flex: 1,
    marginLeft: 10,
  },

  infoLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 5,
  },

  infoValue: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },

  infoSubvalue: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
  },

  currentPlanCard: {
    padding: 17,
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 18,
  },

  currentPlanIcon: {
    width: 52,
    height: 52,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
  },

  currentPlanContent: {
    flex: 1,
    marginLeft: 13,
  },

  currentPlanLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },

  currentPlanName: {
    color: colors.accent,
    fontSize: 20,
    fontWeight: '900',
    marginTop: 3,
  },

  currentPlanDescription: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },

  pendingCard: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
    borderColor:
      'rgba(255, 200, 87, 0.3)',
  },

  pendingIcon: {
    width: 46,
    height: 46,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor:
      'rgba(255, 200, 87, 0.08)',
  },

  pendingContent: {
    flex: 1,
    marginLeft: 12,
  },

  pendingTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
  },

  pendingText: {
    color: colors.medium,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 4,
  },

  pendingDate: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
  },

  planCard: {
    padding: 17,
    marginBottom: 18,
  },

  planHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 15,
  },

  repeatPay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.accentDark,
  },

  repeatPayText: {
    flexShrink: 1,
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
  },

  compareButton: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.accentDark,
    backgroundColor: colors.accentSoft,
  },

  compareButtonText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },

  planHeaderTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
  },

  planHeaderText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },

  stepList: {
    gap: 8,
    marginTop: 10,
  },

  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  stepNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },

  stepNumberText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
  },

  stepText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },

  planList: {
    gap: 9,
  },

  planOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.line,
  },

  planOptionSelected: {
    borderColor: colors.accent,
    backgroundColor:
      'rgba(0, 229, 255, 0.08)',
  },

  planOptionCurrent: {
    borderColor: colors.border,
  },

  planRadio: {
    width: 21,
    height: 21,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },

  planRadioSelected: {
    borderColor: colors.accent,
  },

  planRadioInner: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.accent,
  },

  planOptionContent: {
    flex: 1,
    marginLeft: 11,
  },

  planOptionTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  planName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },

  planNameSelected: {
    color: colors.accent,
  },

  currentBadge: {
    marginLeft: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: radii.round,
    backgroundColor: colors.overlay,
    borderWidth: 1,
    borderColor: colors.border,
  },

  currentBadgeText: {
    color: colors.muted,
    fontSize: 7,
    fontWeight: '900',
    letterSpacing: 0.7,
  },

  planDescription: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 3,
  },

  planPrice: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 5,
  },

  planPriceSelected: {
    color: colors.accent,
  },

  planPriceSuffix: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '500',
  },

  gcashPlanBox: {
    marginTop: 6,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.28)',
    backgroundColor: 'rgba(0, 229, 255, 0.06)',
  },

  gcashPlanIcon: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },

  gcashPlanContent: {
    marginTop: 9,
  },

  gcashPlanTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '900',
  },

  gcashPlanText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 3,
  },

  gcashPayButton: {
    minHeight: 44,
    marginTop: 10,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  gcashPayButtonText: {
    color: colors.bg,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 7,
  },

  balancePayButton: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },

  balancePayButtonText: {
    color: colors.bg,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 6,
  },

  qrModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 10, 20, 0.82)',
    justifyContent: 'center',
    padding: 18,
  },

  qrModalCard: {
    borderRadius: radii.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 17,
  },

  qrModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  qrModalIcon: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  qrModalHeaderText: {
    flex: 1,
    marginLeft: 10,
  },

  qrModalTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '900',
  },

  qrModalSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },

  qrCloseButton: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    alignItems: 'center',
    justifyContent: 'center',
  },

  qrAmountCard: {
    marginTop: 14,
    padding: 12,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    alignItems: 'center',
  },

  qrAmountLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },

  qrAmount: {
    color: colors.accent,
    fontSize: 28,
    fontWeight: '900',
    marginTop: 3,
  },

  qrImageFrame: {
    alignSelf: 'center',
    width: 230,
    height: 230,
    marginTop: 14,
    padding: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
  },

  qrImage: {
    width: '100%',
    height: '100%',
  },

  qrMissingBox: {
    minHeight: 190,
    marginTop: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },

  qrMissingTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '900',
    marginTop: 9,
  },

  qrMissingText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 5,
  },

  qrInstruction: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 12,
  },

  openGcashButton: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 13,
  },

  openGcashButtonText: {
    color: colors.bg,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 7,
  },

  paidButton: {
    minHeight: 46,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.overlay,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },

  paidButtonText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 7,
  },

  qrSecurityText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
    marginTop: 10,
  },

  paymentBox: {
    marginTop: 16,
    padding: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.overlay,
  },

  paymentBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },

  paymentBoxIcon: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },

  paymentBoxHeaderText: {
    flex: 1,
    marginLeft: 10,
  },

  paymentBoxTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },

  paymentBoxSubtitle: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 2,
  },

  paymentModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },

  paymentMode: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#31577D',
    backgroundColor: '#102B49',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  paymentModeDisabled: {
    opacity: 0.4,
  },

  paymentModeSelected: {
    borderColor: colors.accent,
    backgroundColor: '#173F67',
  },

  paymentModeText: {
    color: '#B8CCE3',
    fontSize: 12,
    fontWeight: '800',
    marginLeft: 6,
  },

  paymentModeTextSelected: {
    color: '#FFFFFF',
  },

  paymentModeHint: {
    color: '#9FB8D4',
    fontSize: 12,
    lineHeight: 15,
    marginBottom: 12,
  },

  fieldLabel: {
    color: '#BFD4EA',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginTop: 14,
    marginBottom: 7,
  },

  paymentMethodRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },

  paymentMethod: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#2E4D70',
    backgroundColor: '#102744',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  paymentMethodSelected: {
    borderColor: colors.accent,
    backgroundColor: '#17385C',
  },

  paymentMethodText: {
    color: '#B8CCE3',
    fontSize: 12,
    fontWeight: '800',
    marginLeft: 6,
  },

  paymentMethodTextSelected: {
    color: '#FFFFFF',
  },

  paymentInputWrap: {
    minHeight: 50,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#2E4D70',
    backgroundColor: '#102744',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },

  paymentInputWrapLocked: {
    opacity: 0.7,
  },

  currencyPrefix: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '800',
  },

  paymentInput: {
    flex: 1,
    color: '#F3F8FF',
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 7,
  },

  paymentTextInput: {
    minHeight: 50,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#2E4D70',
    backgroundColor: '#102744',
    color: '#F3F8FF',
    paddingHorizontal: 13,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 10,
  },

  proofSection: {
    marginTop: 4,
  },

  proofButton: {
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#31577D',
    backgroundColor: '#102B49',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },

  proofButtonText: {
    color: '#DCEBFA',
    fontSize: 12,
    fontWeight: '800',
    marginLeft: 7,
  },

  proofFileText: {
    color: colors.success,
    fontSize: 12,
    marginTop: 7,
  },

  proofHint: {
    color: '#8FA8C2',
    fontSize: 12,
    lineHeight: 15,
    marginTop: 7,
  },

  scheduledChangeCard: {
    marginTop: 15,
    padding: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#31577D',
    backgroundColor: '#0E2946',
  },

  scheduledChangeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  scheduledChangeTitle: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    marginLeft: 7,
  },

  scheduledChangePlan: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 9,
  },

  scheduledChangeText: {
    color: '#AFC5DB',
    fontSize: 12,
    lineHeight: 15,
    marginTop: 5,
  },

  scheduledChangeDate: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 7,
  },

  scheduledActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },

  secondaryAction: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#31577D',
    backgroundColor: '#12304F',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  secondaryActionText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 5,
  },

  dangerAction: {
    minWidth: 105,
    minHeight: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 92, 122, 0.3)',
    backgroundColor: 'rgba(255, 92, 122, 0.08)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  dangerActionText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '900',
    marginLeft: 5,
  },

  paymentHint: {
    color: '#9FB8D4',
    fontSize: 12,
    lineHeight: 15,
    marginTop: 5,
    marginBottom: 7,
  },

  verificationNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 4,
    padding: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },

  verificationText: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginLeft: 8,
  },

  planNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 14,
    padding: 11,
    borderRadius: radii.sm,
    backgroundColor:
      'rgba(88, 166, 255, 0.07)',
    borderWidth: 1,
    borderColor:
      'rgba(88, 166, 255, 0.15)',
  },

  planNoticeText: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginLeft: 8,
  },

  primaryButton: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginTop: 14,
  },

  primaryButtonText: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '900',
    marginLeft: 8,
  },

  scheduledButton: {
    backgroundColor: '#285A86',
  },

  disabledButton: {
    opacity: 0.5,
  },

  balanceCard: {
    padding: 17,
    marginBottom: 18,
  },

  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  balanceIcon: {
    width: 51,
    height: 51,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
  },

  balanceContent: {
    flex: 1,
    marginLeft: 13,
  },

  balanceLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },

  balanceAmount: {
    color: colors.text,
    fontSize: 25,
    fontWeight: '900',
    marginTop: 2,
  },

  balanceHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },

  listCard: {
    paddingHorizontal: 15,
    marginBottom: 18,
  },

  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },

  lastListRow: {
    borderBottomWidth: 0,
  },

  listIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.sm,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  listMain: {
    flex: 1,
    marginLeft: 10,
    marginRight: 8,
  },

  listTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },

  listSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
    lineHeight: 15,
  },

  listRight: {
    alignItems: 'flex-end',
  },

  amountText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '900',
  },

  listStatus: {
    fontSize: 11,
    fontWeight: '800',
    marginTop: 3,
  },

  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },

  requestIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.sm,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  requestMain: {
    flex: 1,
    marginLeft: 10,
    marginRight: 8,
  },

  requestTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },

  requestSubtitle: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 3,
  },

  requestDate: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },

  requestStatus: {
    fontSize: 12,
    fontWeight: '900',
  },

  emptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 18,
  },

  emptyIcon: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.input,
  },

  emptyContent: {
    flex: 1,
    marginLeft: 11,
  },

  emptyTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },

  emptyDescription: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 3,
  },

  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    marginTop: 2,
  },

  supportIcon: {
    width: 45,
    height: 45,
    borderRadius: radii.md,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  supportContent: {
    flex: 1,
    marginHorizontal: 12,
  },

  supportTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },

  supportText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 3,
  },

  signOutButton: {
    height: 48,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor:
      'rgba(255, 92, 122, 0.3)',
    backgroundColor:
      'rgba(255, 92, 122, 0.05)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },

  signOutText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '800',
    marginLeft: 7,
  },

  pressed: {
    opacity: 0.72,
  },

  bottomSpace: {
    height: 20,
  },

  // Overdue / disconnection banner
  overdueCard: {
    padding: 16,
    marginBottom: 18,
    borderColor: 'rgba(255, 92, 122, 0.45)',
    backgroundColor: 'rgba(255, 92, 122, 0.08)',
  },

  overdueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },

  overdueContent: {
    flex: 1,
    marginLeft: 12,
  },

  overdueTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '900',
  },

  overdueText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },

  overduePay: {
    minHeight: 46,
    marginTop: 14,
    borderRadius: radii.md,
    backgroundColor: colors.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },

  overduePayText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '900',
  },

  overdueWaiting: {
    color: colors.medium,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 12,
  },

  applyPlanButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 12,
    paddingHorizontal: 16,
    height: 40,
    borderRadius: radii.round,
    backgroundColor: colors.accent,
  },

  applyPlanButtonText: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '900',
  },

  // Balance, bills and sent payments
  balanceWaiting: {
    color: colors.medium,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 5,
  },

  billRow: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },

  billTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  billNote: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 8,
    marginLeft: 48,
  },

  billWaiting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    marginLeft: 48,
  },

  billWaitingText: {
    flex: 1,
    color: colors.medium,
    fontSize: 12,
    fontWeight: '700',
  },

  billPay: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 10,
    marginLeft: 48,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.accentDark,
    backgroundColor: colors.overlay,
  },

  billPayText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
  },

  showAll: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
  },

  showAllText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },

  rejectBox: {
    marginTop: 10,
    marginLeft: 48,
    padding: 10,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: 'rgba(255, 92, 122, 0.3)',
    backgroundColor: 'rgba(255, 92, 122, 0.07)',
  },

  rejectText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
  },

  requestReason: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 15,
    marginTop: 4,
  },
})
