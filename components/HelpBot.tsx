import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, radii, shadows } from '@/constants/theme'
import { tourRef } from '@/lib/tour'
import { RobotMark } from '@/components/RobotMark'
import { ServiceRatingModal } from '@/components/RatingPrompt'
import { useDecorativeMotion } from '@/lib/performance'
import { supabase } from '@/lib/supabase'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { fetchBills, formatDay, openBills, totalBalance } from '@/lib/billing'
import { matchTopicId, formatBillAnswer, formatPlanAnswer, formatNextJobAnswer, type AccountSummary, type TechJobSummary } from '@/lib/helpbot'
import { lineMatch, useLineId } from '../lib/currentLine'

const HINT_KEY = 'helpbot_hint_starts_v1'
const HINT_MAX_STARTS = 3
let hintShownThisStart = false

// A small help bot for customers. It answers common questions from a fixed list
// (no LLM, no API key) with typo- and Bisaya-tolerant matching, and for bill/plan
// questions it reads the customer's REAL plan and balance so the answer is
// specific. It links to the right screen; anything it can't answer is pointed at
// Requests & Help, where staff reply.
// The Technicians tab lists the customer's jobs; each opens that job's chat.
// Matching + answer formatting live in lib/helpbot.ts (unit-tested with node --test).

type Mode = 'bot' | 'tech'
type Job = { id: string; request_type: string | null; issue_type: string | null; status: string | null; created_at: string }

const DONE = /cancel|complete|resolved|done|closed/i

type Topic = {
  id: string
  keywords: string[]
  answer: string
  action?: { label: string; route: '/payment' | '/requests' | '/referrals' | '/profile' | '/customer' | '/jobs' | '/materials' | 'change-rating' }
}

const TOPICS: Topic[] = [
  {
    id: 'rating',
    keywords: ['rating', 'rated', 'rate', 'review', 'feedback', 'stars', 'star', 'change my rating', 'edit rating'],
    answer:
      'You can rate our service one time. If you want to change the rating you gave, tap the button below and choose new stars. Technician ratings for finished jobs cannot be changed.',
    action: { label: 'Change my rating', route: 'change-rating' },
  },
  {
    id: 'plans',
    keywords: ['plan', 'plans', 'price', 'prices', 'cost', 'how much', 'speed', 'mbps', 'monthly', 'rate', 'package', '750', '1000', '1500', '2000'],
    answer:
      'Plan prices and the one-time installation fee can change. Open Plan & Bills to see the current prices and the amount due before you apply.',
    action: { label: 'Open Payment', route: '/payment' },
  },
  {
    id: 'gcash',
    keywords: ['gcash', 'qr', 'scan', 'pay', 'paying', 'how to pay', 'payment method', 'instapay', 'send money'],
    answer:
      'To pay with GCash: open Payment, choose a plan, pick GCash, then tap "Pay with GCash" and scan the QR with your GCash app. Pay the exact amount shown. After paying, come back, enter your GCash number and the reference number, upload the receipt, and submit.',
    action: { label: 'Open Payment', route: '/payment' },
  },
  {
    id: 'verify',
    keywords: ['verify', 'verified', 'verification', 'confirm', 'confirmed', 'pending', 'not yet', 'paid already', 'received', 'status', 'approved', 'how long'],
    answer:
      'Payments are checked by hand. Accounting compares your reference number and receipt with the money received, then verifies it. Until then your request shows as pending in Payment. Pull down on the Payment screen to refresh the status.',
    action: { label: 'Check my payment', route: '/payment' },
  },
  {
    id: 'receipt',
    keywords: ['receipt', 'proof', 'reference', 'reference number', 'upload', 'screenshot'],
    answer:
      'Upload a clear screenshot of your GCash or bank receipt and type the reference number exactly as shown on it. Accounting uses both to verify your payment, so they must match.',
    action: { label: 'Open Payment', route: '/payment' },
  },
  {
    id: 'change',
    keywords: ['change plan', 'upgrade', 'downgrade', 'switch', 'different plan', 'new plan', 'cancel plan', 'remove plan'],
    answer:
      'You can switch plans in the Payment tab. A paid plan change starts after your current billing period ends. If you scheduled the wrong plan, remove it from the scheduled-change card and pick another.',
    action: { label: 'Open Payment', route: '/payment' },
  },
  {
    id: 'bill',
    keywords: ['bill', 'billing', 'due', 'balance', 'outstanding', 'overdue', 'disconnect', 'disconnected', 'reminder', 'late'],
    answer:
      'Your balance and bills are in the Payment tab. You get a reminder 5 days before a bill is due or your plan period ends. If a bill is overdue, pay it and submit your proof so Accounting can verify it.',
    action: { label: 'See my bills', route: '/payment' },
  },
  {
    id: 'repair',
    keywords: ['repair', 'slow', 'no internet', 'no connection', 'internet', 'connection', 'signal', 'online', 'not working', 'broken', 'problem', 'issue', 'technician', 'down', 'router', 'wifi', 'wi-fi', 'disconnected'],
    answer:
      'Sorry about the trouble. Open Requests & Help, choose Repair / Issue, and describe what is happening. A technician will follow up. Restarting your router for a minute is worth trying first.',
    action: { label: 'Report an issue', route: '/requests' },
  },
  {
    id: 'referral',
    keywords: ['referral', 'refer', 'reward', 'invite', 'friend', 'code', 'earn'],
    answer:
      'Share your referral code with a friend. The reward is added to your balance once your referral is installed and their payment is confirmed. Signing up alone does not count.',
    action: { label: 'Open Referrals', route: '/referrals' },
  },
  {
    id: 'account',
    keywords: ['account', 'profile', 'password', 'email', 'number', 'mobile', 'address', 'name', 'update'],
    answer:
      'Your account details are in the Profile tab. If something is wrong and you cannot change it there, send a request in Requests & Help and staff will update it.',
    action: { label: 'Open Profile', route: '/profile' },
  },
  {
    id: 'human',
    keywords: ['human', 'person', 'staff', 'agent', 'talk', 'call', 'contact', 'support', 'help', 'help me', 'speak', 'tao', 'tawo'],
    answer:
      'For anything I cannot answer, send a message in Requests & Help. Staff will see it and get back to you.',
    action: { label: 'Open Requests & Help', route: '/requests' },
  },
]

const SUGGESTIONS = [
  { label: 'How do I pay with GCash?', topic: 'gcash' },
  { label: 'What plans are there?', topic: 'plans' },
  { label: 'Is my payment verified?', topic: 'verify' },
  { label: 'Report a problem', topic: 'repair' },
]

const FALLBACK =
  "I'm not sure about that one. I can help with plans, paying with GCash, payment status, bills, repairs and referrals. For anything else, send a message in Requests & Help and staff will reply."

type Message = {
  id: number
  from: 'bot' | 'me'
  text: string
  action?: Topic['action']
}

function answerFor(input: string, topics: Topic[]): Topic | null {
  // Typo- and Bisaya-tolerant matching lives in lib/helpbot (unit-tested).
  const id = matchTopicId(input, topics)
  return id ? topics.find((t) => t.id === id) ?? null : null
}

const GREETING: Message = {
  id: 0,
  from: 'bot',
  text: 'Hi! I’m the PKC help bot. Ask me about plans, GCash payments, bills or repairs, or tap a question below.',
}

// ---- technician / staff side ----------------------------------------------
// Same engine, different brain: the bot a field technician gets. "My next job"
// reads real data; the ts-* topics are on-site troubleshooting playbooks.
const TECH_TOPICS: Topic[] = [
  {
    id: 'nextjob',
    keywords: ['next job', 'my job', 'my jobs', 'today', 'schedule', 'where', 'next', 'assignment', 'assigned', 'trabaho', 'asa', 'route'],
    answer: 'Your assigned jobs are in the Jobs tab, soonest first. Open it to see the customer, the address and to navigate there.',
    action: { label: 'Open Jobs', route: '/jobs' },
  },
  {
    id: 'materials-how',
    keywords: ['materials', 'material', 'record materials', 'log materials', 'used', 'returned', 'return', 'stock', 'cable', 'connectors', 'gamit', 'inventory'],
    answer: 'On the job, open Materials and log what you took Out, what you Used, and what you Returned. Keep it accurate so stock stays correct — Returned items go back to inventory.',
    action: { label: 'Open Materials', route: '/materials' },
  },
  {
    id: 'signature',
    keywords: ['signature', 'sign', 'customer sign', 'pirma', 'sign off', 'proof of work'],
    answer: 'When the work is finished, open the job in Jobs and collect the customer’s signature before you mark it done. The signature is saved as proof the job was completed.',
    action: { label: 'Open Jobs', route: '/jobs' },
  },
  {
    id: 'complete-job',
    keywords: ['complete', 'mark done', 'finish', 'finished', 'done', 'resolve', 'resolved', 'tapos', 'humana', 'close job'],
    answer: 'To finish a job: set it In Progress when you arrive, record the materials, collect the customer’s signature, then mark it Complete. It then moves to your finished list.',
    action: { label: 'Open Jobs', route: '/jobs' },
  },
  {
    id: 'ts-los',
    keywords: ['no light', 'los', 'red light', 'no los', 'ilaw', 'patay', 'onu', 'ont', 'no signal', 'loss of signal', 'pula'],
    answer:
      'No light / red LOS on the ONU usually means no fiber signal:\n1. Check the LOS light — red or blinking = no signal.\n2. Reseat the fiber connector at the ONU and the wall; look for sharp bends or breaks in the drop.\n3. Clean the connector tip if it looks dirty.\n4. Still red after reseating? It may be upstream (splitter/NAP) — log it as a backbone/line issue, not the house.',
  },
  {
    id: 'ts-nointernet',
    keywords: ['no internet', 'after install', 'pppoe', 'no connection', 'walay internet', 'wala internet', 'not connecting', 'cant connect', 'cannot connect'],
    answer:
      'Internet down but the ONU light is OK:\n1. Confirm the ONU/router has power and the PON light is solid.\n2. Check the PPPoE account — correct username/password provisioned for this client.\n3. Reboot the ONU/router once.\n4. Ping the gateway from the client device. Still down? Confirm the account is active and not suspended in the system before escalating.',
  },
  {
    id: 'ts-slow',
    keywords: ['slow', 'speed', 'hinay', 'mabagal', 'buffering', 'laggy', 'bagal'],
    answer:
      'Slow speed:\n1. Run a speed test wired to the ONU/router first, to rule out Wi-Fi.\n2. If wired is fine it’s Wi-Fi — check signal, interference and distance; reposition the router.\n3. Confirm the plan speed matches what they pay for.\n4. Check for many devices or heavy usage. Note the readings on the job.',
  },
  {
    id: 'escalate',
    keywords: ['office', 'dispatch', 'admin', 'stuck', 'escalate', 'ask office', 'backbone', 'supervisor', 'boss', 'help', 'tabang'],
    answer:
      'If you can’t resolve it on site, log the details on the job — what you checked, the readings, photos — and flag it for the office / backbone team to escalate. Don’t leave the job in limbo; set the right status so dispatch can see it.',
  },
]

const TECH_SUGGESTIONS = [
  { label: 'What’s my next job?', topic: 'nextjob' },
  { label: 'How do I log materials?', topic: 'materials-how' },
  { label: 'No light / LOS on the ONU', topic: 'ts-los' },
  { label: 'No internet after install', topic: 'ts-nointernet' },
]

const TECH_FALLBACK =
  'I can help with your jobs, materials, finishing a job, and common fixes (no LOS, no internet, slow speed). For anything else, log it on the job or ask the office.'

const TECH_GREETING: Message = {
  id: 0,
  from: 'bot',
  text: 'Hi! I’m your field assistant. Ask about your next job, how to log materials or finish a job, or common fixes — no LOS, no internet, slow speed.',
}

export function HelpBot({ role = 'customer' }: { role?: 'customer' | 'technician' } = {}) {
  const router = useRouter()
  const isTech = role === 'technician'
  const topics = isTech ? TECH_TOPICS : TOPICS
  const suggestions = isTech ? TECH_SUGGESTIONS : SUGGESTIONS
  const [ratingOpen, setRatingOpen] = useState(false)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [messages, setMessages] = useState<Message[]>(() => [isTech ? TECH_GREETING : GREETING])
  const [mode, setMode] = useState<Mode>('bot')
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [acct, setAcct] = useState<AccountSummary | null>(null)
  const [techJob, setTechJob] = useState<TechJobSummary | null>(null)

  const lineId = useLineId()
  // Load the customer's real plan + balance once the bot opens, so answers about
  // bills and plans are specific. Failures fall back silently to canned answers.
  useEffect(() => {
    if (!open || isTech) return
    let alive = true
    void (async () => {
      const { data: auth } = await supabase.auth.getUser()
      const userId = auth.user?.id
      if (!userId) return
      const { data: client } = await supabase
        .from('clients')
        .select('id, plan_name, disconnection_flag')
        .match(await lineMatch(userId)).limit(1)
        .maybeSingle()
      if (!client || !alive) return
      let balance = 0
      let dueLabel: string | null = null
      try {
        const bills = await fetchBills(client.id as string)
        balance = totalBalance(bills)
        const open = openBills(bills)
        if (open.length && open[0].due_date) dueLabel = formatDay(open[0].due_date)
      } catch {
        // keep defaults; the bot will use its canned answers
      }
      if (!alive) return
      setAcct({
        planName: (client.plan_name as string | null) ?? null,
        balance,
        dueLabel,
        disconnect: Boolean(client.disconnection_flag),
      })
    })()
    return () => {
      alive = false
    }
  }, [open, isTech, lineId])

  // Technician: load the next active job (soonest first) so "my next job" is real.
  useEffect(() => {
    if (!open || !isTech) return
    let alive = true
    void (async () => {
      const { data: auth } = await supabase.auth.getUser()
      const uid = auth.user?.id
      if (!uid) return
      const { data: rows } = await supabase
        .from('repair_records')
        .select('id, client_id, repair_date, status')
        .eq('technician_user_id', uid)
        .not('status', 'ilike', '%complete%')
        .not('status', 'ilike', '%resolved%')
        .not('status', 'ilike', '%done%')
        .not('status', 'ilike', '%fixed%')
        .not('status', 'ilike', '%cancel%')
        .order('repair_date', { ascending: true })
      if (!alive) return
      const list = (rows ?? []) as { client_id: string | null; status: string | null }[]
      if (!list.length) {
        setTechJob({ count: 0, customerName: null, area: null, status: null })
        return
      }
      const next = list[0]
      let customerName: string | null = null
      let area: string | null = null
      if (next.client_id) {
        const { data: c } = await supabase
          .from('clients')
          .select('customer_name, area')
          .eq('id', next.client_id)
          .maybeSingle()
        customerName = (c?.customer_name as string | null) ?? null
        area = (c?.area as string | null) ?? null
      }
      if (!alive) return
      setTechJob({ count: list.length, customerName, area, status: next.status ?? null })
    })()
    return () => {
      alive = false
    }
  }, [open, isTech])

  useEffect(() => {
    if (!open || isTech || mode !== 'tech') return
    let alive = true
    void (async () => {
      const { data: auth } = await supabase.auth.getUser()
      const userId = auth.user?.id
      if (!userId) return alive ? setJobs([]) : undefined
      const { data: client } = await supabase.from('clients').select('id').match(await lineMatch(userId)).limit(1).maybeSingle()
      if (!client) return alive ? setJobs([]) : undefined
      const { data } = await supabase
        .from('service_requests')
        .select('id, request_type, issue_type, status, created_at')
        .eq('client_id', client.id)
        .order('created_at', { ascending: false })
        .limit(20)
      if (!alive) return
      const rows = (data ?? []) as Job[]
      // Open jobs first, newest first within each group.
      setJobs([...rows.filter((j) => !DONE.test(j.status ?? '')), ...rows.filter((j) => DONE.test(j.status ?? ''))])
    })()
    return () => {
      alive = false
    }
  }, [open, mode, isTech])
  const scroller = useRef<ScrollView>(null)
  const nextId = useRef(1)

  // Gentle pulse on the launcher so customers notice it.
  const pulse = useRef(new Animated.Value(0)).current
  const motion = useDecorativeMotion()
  useEffect(() => {
    // Budget phones / animations off: a still ring, so the screen can rest between taps.
    if (!motion) {
      pulse.setValue(0.5)
      return undefined
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [pulse, motion])

  const ring = useMemo(
    () => ({
      opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
      transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] }) }],
    }),
    [pulse],
  )

  // The launcher can be dragged anywhere, so it never has to cover a button.
  // It snaps to the nearest side edge and stays where the customer leaves it.
  const { width, height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const SIZE = 48
  const MARGIN = 10
  const TOP_LIMIT = 70
  const BOTTOM_LIMIT = 96 + insets.bottom // clears the tab bar
  const position = useRef(
    new Animated.ValueXY({ x: width - SIZE - MARGIN, y: height - SIZE - BOTTOM_LIMIT - 70 }),
  ).current
  const current = useRef({ x: width - SIZE - MARGIN, y: height - SIZE - BOTTOM_LIMIT - 70 })
  const dragging = useRef(false)

  // The bot says "Need help?" once per app start, and only for the first few starts, so the
  // hint does not keep covering the screen once people know it is there.
  const [bubbleVisible, setBubbleVisible] = useState(false)
  const [onRight, setOnRight] = useState(true)
  const [nearTop, setNearTop] = useState(false)

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | undefined
    let first: ReturnType<typeof setTimeout> | undefined
    let alive = true
    void (async () => {
      if (hintShownThisStart) return
      const seen = Number(await AsyncStorage.getItem(HINT_KEY).catch(() => null)) || 0
      if (!alive || seen >= HINT_MAX_STARTS) return
      hintShownThisStart = true
      first = setTimeout(() => {
        setBubbleVisible(true)
        void AsyncStorage.setItem(HINT_KEY, String(seen + 1)).catch(() => {})
        hideTimer = setTimeout(() => setBubbleVisible(false), 5000)
      }, 2500)
    })()
    return () => {
      alive = false
      if (first) clearTimeout(first)
      if (hideTimer) clearTimeout(hideTimer)
    }
  }, [])

  useEffect(() => {
    const id = position.addListener((value) => {
      current.current = value
      setOnRight(value.x + SIZE / 2 >= width / 2)
      setNearTop(value.y < 110)
    })
    return () => position.removeListener(id)
  }, [position, width])

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragging.current = false
          position.setOffset({ x: current.current.x, y: current.current.y })
          position.setValue({ x: 0, y: 0 })
        },
        onPanResponderMove: (_event, gesture) => {
          if (Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6) dragging.current = true
          position.setValue({ x: gesture.dx, y: gesture.dy })
        },
        onPanResponderRelease: () => {
          position.flattenOffset()

          if (!dragging.current) {
            setOpen(true)
            return
          }

          const x = current.current.x + SIZE / 2 < width / 2 ? MARGIN : width - SIZE - MARGIN
          const y = Math.min(Math.max(current.current.y, TOP_LIMIT), height - SIZE - BOTTOM_LIMIT)
          Animated.spring(position, {
            toValue: { x, y },
            friction: 7,
            tension: 90,
            useNativeDriver: false,
          }).start()
        },
      }),
    [position, width, height],
  )

  function push(message: Omit<Message, 'id'>) {
    setMessages((current) => [...current, { ...message, id: nextId.current++ }])
  }

  function ask(question: string, topicId?: string) {
    const trimmed = question.trim()
    if (!trimmed) return

    push({ from: 'me', text: trimmed })
    setText('')

    const topic = (topicId ? topics.find((t) => t.id === topicId) : null) ?? answerFor(trimmed, topics)
    setTimeout(() => {
      if (!topic) {
        push(
          isTech
            ? { from: 'bot', text: TECH_FALLBACK, action: { label: 'Open Jobs', route: '/jobs' } }
            : { from: 'bot', text: FALLBACK, action: { label: 'Open Requests & Help', route: '/requests' } },
        )
        return
      }
      // Fill in the user's real data where we have it.
      let text = topic.answer
      if (isTech) {
        if (topic.id === 'nextjob' && techJob) text = formatNextJobAnswer(techJob)
      } else if (acct) {
        if (topic.id === 'bill') text = formatBillAnswer(acct)
        else if (topic.id === 'plans') text = formatPlanAnswer(acct)
      }
      push({ from: 'bot', text, action: topic.action })
    }, 350)
  }

  useEffect(() => {
    const timer = setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60)
    return () => clearTimeout(timer)
  }, [messages, open])

  function go(route: NonNullable<Topic['action']>['route']) {
    setOpen(false)
    if (route === 'change-rating') {
      setRatingOpen(true)
      return
    }
    router.push(route)
  }

  function openJob(id: string) {
    setOpen(false)
    router.push({ pathname: '/chat', params: { request: id } })
  }

  return (
    <>
      <Animated.View
        {...panResponder.panHandlers}
        accessibilityRole="button"
        accessibilityLabel="Open help bot. Drag to move."
        ref={tourRef('help-bot')}
        style={[styles.launcher, { transform: position.getTranslateTransform() }]}
      >
        {bubbleVisible && !open ? (
          <View
            pointerEvents="none"
            style={[
              styles.hint,
              onRight ? styles.hintRight : styles.hintLeft,
              nearTop ? styles.hintBelow : styles.hintAbove,
            ]}
          >
            <Text style={styles.hintText}>Need help? Tap here</Text>
          </View>
        ) : null}
        <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
        <Ionicons name="chatbubble-ellipses" size={22} color={colors.bg} />
      </Animated.View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <Pressable style={styles.dismiss} onPress={() => setOpen(false)} />

          <View style={[styles.sheet, { paddingBottom: 14 + insets.bottom }]}>
            <View style={styles.header}>
              <RobotMark small />
              <View style={styles.headerText}>
                <Text style={styles.title}>{isTech ? 'Field Assistant' : mode === 'bot' ? 'PKC Help Bot' : 'Talk to a technician'}</Text>
                <Text style={styles.subtitle}>{isTech ? 'Jobs, how-tos and on-site fixes' : mode === 'bot' ? 'Quick answers, any time' : 'Pick a job to chat with its technician'}</Text>
              </View>
              <Pressable onPress={() => setOpen(false)} style={styles.close} accessibilityLabel="Close help bot">
                <Ionicons name="close" size={22} color={colors.muted} />
              </Pressable>
            </View>

            {!isTech && (
              <View style={styles.modes}>
                {(['bot', 'tech'] as Mode[]).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setMode(m)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === m }}
                    style={[styles.modeBtn, mode === m && styles.modeBtnOn]}
                  >
                    <Ionicons name={m === 'bot' ? 'sparkles' : 'construct'} size={14} color={mode === m ? colors.bg : colors.muted} />
                    <Text style={[styles.modeText, mode === m && styles.modeTextOn]}>{m === 'bot' ? 'PKC Bot' : 'Technicians'}</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {mode === 'tech' ? (
              <ScrollView style={styles.chat} contentContainerStyle={styles.chatContent}>
                {jobs === null ? (
                  <Text style={styles.empty}>Loading your jobs…</Text>
                ) : jobs.length === 0 ? (
                  <View style={[styles.bubble, styles.bubbleBot]}>
                    <Text style={styles.bubbleText}>
                      You have no jobs yet. Report a problem in Requests and a technician is assigned to you. You can then chat with them here.
                    </Text>
                    <Pressable onPress={() => go('/requests')} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                      <Text style={styles.actionText}>Report a problem</Text>
                      <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                    </Pressable>
                  </View>
                ) : (
                  jobs.map((job) => {
                    const done = DONE.test(job.status ?? '')
                    return (
                      <Pressable key={job.id} onPress={() => openJob(job.id)} style={({ pressed }) => [styles.job, done && styles.jobDone, pressed && styles.pressed]}>
                        <Ionicons name="chatbubbles" size={20} color={done ? colors.muted : colors.accent} />
                        <View style={styles.headerText}>
                          <Text style={styles.jobTitle}>{job.issue_type || (job.request_type === 'repair' ? 'Repair' : 'Installation')}</Text>
                          <Text style={styles.subtitle}>
                            {job.status || 'Pending'} · {formatDay(job.created_at)}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                      </Pressable>
                    )
                  })
                )}
              </ScrollView>
            ) : (
            <>
            <ScrollView ref={scroller} style={styles.chat} contentContainerStyle={styles.chatContent} keyboardShouldPersistTaps="handled">
              {messages.map((message) => (
                <View key={message.id} style={[styles.row, message.from === 'me' && styles.rowMe]}>
                  <View style={[styles.bubble, message.from === 'me' ? styles.bubbleMe : styles.bubbleBot]}>
                    <Text style={[styles.bubbleText, message.from === 'me' && styles.bubbleTextMe]}>{message.text}</Text>
                    {message.action ? (
                      <Pressable onPress={() => go(message.action!.route)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                        <Text style={styles.actionText}>{message.action.label}</Text>
                        <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </ScrollView>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipsContent} keyboardShouldPersistTaps="handled">
              {suggestions.map((s) => (
                <Pressable key={s.topic} onPress={() => ask(s.label, s.topic)} style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                  <Text style={styles.chipText}>{s.label}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.inputRow}>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Ask a question…"
                placeholderTextColor={colors.muted}
                style={styles.input}
                returnKeyType="send"
                onSubmitEditing={() => ask(text)}
              />
              <Pressable onPress={() => ask(text)} disabled={!text.trim()} style={({ pressed }) => [styles.send, !text.trim() && styles.sendDisabled, pressed && styles.pressed]}>
                <Ionicons name="send" size={18} color={colors.bg} />
              </Pressable>
            </View>
            </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {ratingOpen ? (
        <ServiceRatingModal
          onClose={() => setRatingOpen(false)}
          onDone={() => {
            setRatingOpen(false)
            Alert.alert('Rating updated', 'Thank you for your feedback.')
          }}
        />
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  launcher: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 48,
    height: 48,
    opacity: 0.92,
    borderRadius: radii.round,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.glow,
  },
  hint: {
    position: 'absolute',
    width: 168,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  hintAbove: {
    bottom: 56,
  },
  hintBelow: {
    top: 56,
  },
  hintRight: {
    right: 0,
  },
  hintLeft: {
    left: 0,
  },
  hintText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  ring: {
    position: 'absolute',
    width: 48,
    height: 48,
    borderRadius: radii.round,
    backgroundColor: colors.accent,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(2, 6, 12, 0.6)',
  },
  dismiss: {
    flex: 1,
  },
  sheet: {
    height: '78%',
    backgroundColor: colors.panel,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
    paddingBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  headerText: {
    flex: 1,
    marginLeft: 12,
  },
  title: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  subtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  close: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modes: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cardLight,
  },
  modeBtnOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  modeText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '800',
  },
  modeTextOn: {
    color: colors.bg,
  },
  job: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.cardLight,
  },
  jobDone: {
    opacity: 0.6,
  },
  jobTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  empty: {
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 20,
  },
  chat: {
    flex: 1,
  },
  chatContent: {
    padding: 16,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
  },
  rowMe: {
    justifyContent: 'flex-end',
  },
  bubble: {
    maxWidth: '86%',
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  bubbleBot: {
    backgroundColor: colors.cardLight,
    borderWidth: 1,
    borderColor: colors.line,
    borderTopLeftRadius: 4,
  },
  bubbleMe: {
    backgroundColor: colors.accent,
    borderTopRightRadius: 4,
  },
  bubbleText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  bubbleTextMe: {
    color: colors.bg,
    fontWeight: '600',
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.accent + '66',
    backgroundColor: colors.accentSoft,
  },
  actionText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },
  chips: {
    flexGrow: 0,
    maxHeight: 48,
  },
  chipsContent: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cardLight,
  },
  chipText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  input: {
    flex: 1,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.input,
    color: colors.text,
    fontSize: 14,
  },
  send: {
    width: 46,
    height: 46,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.75,
  },
})
