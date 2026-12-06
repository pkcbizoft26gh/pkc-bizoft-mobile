import { useCallback, useEffect, useRef, useState } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'

import { colors, radii, shadows } from '@/constants/theme'
import { canPay, fetchBills, fetchSubmissions, mergeReceipts } from '@/lib/billing'
import { registerForPush } from '@/lib/push'
import { requestInboxRefresh, showBanner, subscribeInboxRefresh } from '@/lib/inAppBanner'
import { supabase } from '@/lib/supabase'
import { loadTechInbox } from '@/lib/techInbox'
import { getOpenChat } from '@/lib/chatSeen'
import { businessName } from '@/lib/business'
import { lineMatch, useLineId } from '../lib/currentLine'

// An in-app inbox built from the customer's own records: payments, plan
// requests and bills. Nothing extra is stored on the server. "Unread" is just
// whatever happened after the last time the inbox was opened on this phone.

const SEEN_KEY = 'inbox-last-seen'
const DAY = 86_400_000

type Tone = 'success' | 'warning' | 'danger' | 'info'

export type InboxItem = {
  id: string
  icon: keyof typeof Ionicons.glyphMap
  tone: Tone
  title: string
  body: string
  at: number
  /** Where tapping this item takes the customer. */
  href?: string
}

const TONE: Record<Tone, string> = {
  success: colors.success,
  warning: colors.medium,
  danger: colors.danger,
  info: colors.accent,
}

function peso(value: number | null | undefined) {
  return `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function when(at: number) {
  const days = Math.floor((Date.now() - at) / DAY)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
}

async function loadItems(): Promise<InboxItem[]> {
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return []

  const { data: client } = await supabase.from('clients').select('id').match(await lineMatch(auth.user.id)).limit(1).maybeSingle()
  if (!client) return []

  const [payments, requests, bills, submissions, jobs, withdrawals, reminders, referralNotices] = await Promise.all([
    supabase.from('payments').select('id, amount_paid, payment_method, payment_date').eq('client_id', client.id).order('payment_date', { ascending: false }).limit(10),
    supabase.from('service_requests').select('id, request_type, requested_plan, status, created_at, updated_at').eq('client_id', client.id).order('created_at', { ascending: false }).limit(10),
    // Balances after partial payments, from the same model as Plan & Bills.
    fetchBills(client.id).then((data) => ({ data: data.slice(0, 8) })).catch(() => ({ data: [] as Awaited<ReturnType<typeof fetchBills>> })),
    fetchSubmissions(client.id, 10).then((data) => ({ data: mergeReceipts(data) })).catch(() => ({ data: [] as Awaited<ReturnType<typeof fetchSubmissions>> })),
    supabase.from('repair_records').select('id, job_type, status, technician, accepted_at, created_at, repair_date').eq('client_id', client.id).order('created_at', { ascending: false }).limit(6),
    loadWithdrawals(client.id),
    // Messages Accounting sent by hand. Older databases do not have this yet.
    supabase.rpc('my_reminders', { p_client: client.id }).then((result) => (result.error ? [] : ((result.data ?? []) as { id: number; message: string; sent_at: string }[]))),
    // "Someone used your referral code" notices, kept after the push.
    supabase.rpc('my_referral_notices').then((result) => (result.error ? [] : ((result.data ?? []) as { id: number; message: string; sent_at: string }[]))),
  ])

  const items: InboxItem[] = []

  // The newest reply from the technician or support on each of my requests.
  const requestIds = (requests.data || []).map((r) => r.id)
  if (requestIds.length > 0) {
    const { data: messages } = await supabase
      .from('ticket_messages')
      .select('id, request_id, sender_name, sender_role, body, created_at')
      .in('request_id', requestIds)
      .neq('sender_user_id', auth.user.id)
      .gte('created_at', new Date(Date.now() - 14 * DAY).toISOString())
      .order('created_at', { ascending: false })
      .limit(50)
    const seenRequests = new Set<string>()
    for (const m of (messages || []) as { id: string; request_id: string; sender_name: string | null; sender_role: string; body: string; created_at: string }[]) {
      if (seenRequests.has(m.request_id)) continue
      seenRequests.add(m.request_id)
      items.push({
        id: `msg-${m.id}`,
        icon: 'chatbubbles',
        tone: 'info',
        title: `${m.sender_name || (m.sender_role === 'staff' ? 'Support' : 'Your technician')} sent a message`,
        body: !m.body ? '📷 Photo' : m.body.length > 140 ? `${m.body.slice(0, 140)}…` : m.body,
        at: new Date(m.created_at).getTime(),
        href: `/chat?request=${m.request_id}`,
      })
    }
  }

  for (const p of payments.data || []) {
    const at = p.payment_date ? new Date(`${p.payment_date}T12:00:00`).getTime() : 0
    if (!at) continue
    items.push({
      id: `pay-${p.id}`,
      icon: 'checkmark-circle',
      tone: 'success',
      title: 'Payment received',
      body: `${peso(p.amount_paid)} by ${p.payment_method || 'payment'} was recorded on your account. Tap to see your receipt.`,
      at,
      href: `/payment?receipt=${p.id}`,
    })
  }

  // Payments the customer sent for Accounting to check. When one belongs to a
  // plan application it replaces the plainer request message below.
  const submittedRequestIds = new Set<string>()

  for (const sub of submissions.data || []) {
    if (sub.service_request_id) submittedRequestIds.add(sub.service_request_id)

    const status = String(sub.status || '').toLowerCase()
    const at = new Date(sub.reviewed_at || sub.created_at).getTime()
    const amount = peso(sub.amount_claimed)
    const method = sub.payment_method || 'payment'

    if (status.includes('reject') || status.includes('declin')) {
      // The customer's own withdrawal is not news.
      if (sub.reject_reason === 'Withdrawn by customer') continue
      const why = sub.reject_reason ? ` Reason: ${sub.reject_reason}${sub.reject_note ? ` – ${sub.reject_note}` : ''}.` : ''
      items.push({ id: `sub-${sub.id}`, icon: 'close-circle', tone: 'danger', title: 'Payment was not accepted', body: `Accounting could not verify your ${amount} ${method} payment.${why} Open Plan & Bills to ${sub.billing_id ? 'pay again' : 'apply again'}.`, at, href: '/payment' })
    } else if (status.includes('verif') || status.includes('approv') || status.includes('accept')) {
      items.push({ id: `sub-${sub.id}`, icon: 'checkmark-done-circle', tone: 'success', title: 'Payment verified', body: `Accounting verified your ${amount} ${method} payment. Thank you!`, at, href: '/payment' })
    } else {
      items.push({ id: `sub-${sub.id}`, icon: 'hourglass', tone: 'warning', title: 'Payment sent for checking', body: `Your ${amount} ${method} payment is waiting for Accounting to check it.`, at, href: '/payment' })
    }
  }

  // Repair requests are not payments. Several waiting ones become a single item.
  const waitingRepairs = (requests.data || []).filter(
    (r) => r.request_type === 'repair' && !/(complete|resolved|done|fixed|cancel|reject)/.test(String(r.status || '').toLowerCase()),
  )
  if (waitingRepairs.length > 0) {
    const newest = Math.max(...waitingRepairs.map((r) => new Date(r.updated_at || r.created_at).getTime()))
    items.push({
      id: 'repairs-waiting',
      icon: 'construct',
      tone: 'warning',
      title: waitingRepairs.length === 1 ? 'Your repair request is waiting' : `${waitingRepairs.length} repair requests are waiting`,
      body: 'A technician will pick it up soon. Follow it under Repair status on Home.',
      at: newest,
      href: '/customer',
    })
  }

  for (const r of requests.data || []) {
    if (submittedRequestIds.has(r.id) || r.request_type === 'repair') continue
    const status = String(r.status || '').toLowerCase()
    const at = new Date(r.updated_at || r.created_at).getTime()
    const label = r.request_type === 'plan_change' ? `Plan change${r.requested_plan ? ` (${r.requested_plan})` : ''}` : 'Your request'

    if (status.includes('cancel') || status.includes('reject')) {
      items.push({ id: `req-${r.id}`, icon: 'close-circle', tone: 'danger', title: `${label} was cancelled`, body: 'If this was not expected, submit it again or ask for help in Requests & Help.', at, href: '/requests' })
    } else if (status.includes('install')) {
      items.push({ id: `req-${r.id}`, icon: 'construct', tone: 'success', title: `${label} is approved`, body: 'Accounting verified your payment. A technician will install your connection soon - you can follow it under Repair status on Home.', at, href: '/customer' })
    } else if (status.includes('verif') || status.includes('schedul') || status.includes('paid') || status.includes('approv') || status.includes('complete')) {
      items.push({ id: `req-${r.id}`, icon: 'calendar', tone: 'success', title: `${label} is confirmed`, body: 'Your payment was verified. The plan starts after your current billing period ends.', at, href: '/payment' })
    } else {
      items.push({ id: `req-${r.id}`, icon: 'time', tone: 'warning', title: `${label} is waiting`, body: 'Accounting is checking your payment. Pull down on Payment to refresh the status.', at, href: '/payment' })
    }
  }

  for (const reminder of reminders) {
    items.push({
      id: `reminder-${reminder.id}`,
      icon: 'megaphone',
      tone: 'info',
      title: `Reminder from ${businessName()}`,
      body: reminder.message,
      at: new Date(reminder.sent_at).getTime(),
      href: '/payment',
    })
  }

  for (const notice of referralNotices) {
    items.push({
      id: `referral-${notice.id}`,
      icon: 'people',
      tone: 'success',
      title: 'New referral!',
      body: notice.message,
      at: new Date(notice.sent_at).getTime(),
      href: '/referrals',
    })
  }

  // Technician updates on the customer's installation / repair.
  for (const j of jobs.data || []) {
    const status = String(j.status || '').toLowerCase()
    const what = j.job_type === 'installation' ? 'installation' : 'repair'
    const at = new Date(j.accepted_at || j.created_at || j.repair_date).getTime()
    if (!at) continue

    if (/(complete|resolved|done|fixed)/.test(status)) {
      items.push({ id: `job-${j.id}`, icon: 'checkmark-done-circle', tone: 'success', title: `Your ${what} is done`, body: j.job_type === 'installation' ? `Your connection is installed. Welcome to ${businessName()}!` : 'Your issue was marked as fixed. Tell us if it comes back.', at, href: '/customer' })
    } else if (j.technician) {
      items.push({ id: `job-${j.id}`, icon: 'construct', tone: 'success', title: 'A technician is on your job', body: `${j.technician} accepted your ${what} request and will visit you soon. Details are under Repair status on Home.`, at, href: '/customer' })
    }
  }

  for (const b of bills.data || []) {
    // Nothing to nag about when the bill is paid, or the payment is already with Accounting.
    if (!b.due_date || !canPay(b)) continue
    const due = new Date(`${b.due_date}T00:00:00`).getTime()
    const days = Math.ceil((due - Date.now()) / DAY)

    if (days < 0) {
      items.push({ id: `bill-${b.id}`, icon: 'alert-circle', tone: 'danger', title: 'Bill overdue', body: `${peso(b.balance)} was due ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago. Pay it in Plan & Bills.`, at: due, href: '/payment' })
    } else if (days <= 5) {
      items.push({ id: `bill-${b.id}`, icon: 'receipt', tone: 'warning', title: days === 0 ? 'Bill due today' : `Bill due in ${days} day${days === 1 ? '' : 's'}`, body: `${peso(b.balance)} is due. You can pay and send your receipt in Plan & Bills.`, at: Date.now(), href: '/payment' })
    }
  }

  // Referral payouts Accounting has dealt with.
  for (const w of withdrawals) {
    const status = String(w.status || '').toLowerCase()
    const at = new Date(w.processed_at || w.updated_at || w.requested_at).getTime()
    if (!at) continue
    if (status === 'paid') {
      items.push({ id: `wd-${w.id}`, icon: 'cash', tone: 'success', title: 'Referral payout sent', body: `${peso(w.net_amount)} was sent to your ${w.payout_method || 'payout'} account${w.payout_reference ? ` (ref ${w.payout_reference})` : ''}.`, at, href: '/referrals' })
    } else if (status === 'rejected') {
      items.push({ id: `wd-${w.id}`, icon: 'close-circle', tone: 'danger', title: 'Referral withdrawal was not approved', body: `${w.reject_reason ? `Reason: ${w.reject_reason}. ` : ''}The ${peso(w.gross_amount)} is back in your referral balance.`, at, href: '/referrals' })
    } else if (status === 'processing') {
      items.push({ id: `wd-${w.id}`, icon: 'hourglass', tone: 'warning', title: 'Referral payout is being processed', body: `Accounting is sending your ${peso(w.net_amount)} payout.`, at, href: '/referrals' })
    }
  }

  return items.sort((a, b) => b.at - a.at)
}

type Withdrawal = {
  id: string
  status: string | null
  gross_amount: number | null
  net_amount: number | null
  payout_method: string | null
  payout_reference?: string | null
  reject_reason?: string | null
  requested_at: string
  processed_at: string | null
  updated_at: string | null
}

/** Referral withdrawals for the inbox. Older databases lack the payout columns. */
async function loadWithdrawals(clientId: string): Promise<Withdrawal[]> {
  const detailed = await supabase
    .from('referral_withdrawals')
    .select('id, status, gross_amount, net_amount, payout_method, payout_reference, reject_reason, requested_at, processed_at, updated_at')
    .eq('referrer_client_id', clientId)
    .order('requested_at', { ascending: false })
    .limit(5)
  if (!detailed.error) return (detailed.data || []) as Withdrawal[]

  const basic = await supabase
    .from('referral_withdrawals')
    .select('id, status, gross_amount, net_amount, payout_method, requested_at, processed_at, updated_at')
    .eq('referrer_client_id', clientId)
    .order('requested_at', { ascending: false })
    .limit(5)
  return (basic.data || []) as Withdrawal[]
}

// The tab bar shows the same unread count as the bell, so the bell's hook shares it.
let sharedUnread = 0
const unreadListeners = new Set<(count: number) => void>()

function emitUnread(count: number) {
  sharedUnread = count
  unreadListeners.forEach((listener) => listener(count))
}

/** Subscribes to the unread count; returns the unsubscribe function. */
export function subscribeUnread(listener: (count: number) => void) {
  unreadListeners.add(listener)
  listener(sharedUnread)
  return () => {
    unreadListeners.delete(listener)
  }
}

export type InboxKind = 'customer' | 'technician'

const LOADERS: Record<InboxKind, () => Promise<InboxItem[]>> = {
  customer: loadItems,
  technician: loadTechInbox,
}

const SEEN_KEYS: Record<InboxKind, string> = {
  customer: SEEN_KEY,
  technician: 'tech-inbox-last-seen',
}

/** Loads the inbox and tells you how many items are newer than the last visit. */
export function useInbox(kind: InboxKind = 'customer') {
  const [items, setItems] = useState<InboxItem[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  // Ids already shown once, so only genuinely new items raise the top banner.
  const knownIds = useRef<Set<string> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [next, seen] = await Promise.all([LOADERS[kind](), AsyncStorage.getItem(SEEN_KEYS[kind])])
      const seenAt = Number(seen || 0)

      if (knownIds.current) {
        // A message in the conversation already on screen needs no banner.
        const onScreen = getOpenChat()
        const fresh = next.filter(
          (item) =>
            !knownIds.current!.has(item.id) && item.at > seenAt && !(onScreen && item.href === `/chat?request=${onScreen}`),
        )
        if (fresh.length > 0) {
          const newest = fresh[0]
          showBanner({
            id: newest.id,
            title: fresh.length > 1 ? `${newest.title} (+${fresh.length - 1} more)` : newest.title,
            body: newest.body,
            href: newest.href,
          })
        }
      }
      knownIds.current = new Set(next.map((item) => item.id))
      setItems(next)
      const count = next.filter((item) => item.at > seenAt).length
      setUnread(count)
      emitUnread(count)
    } catch {
      // Keep whatever was shown before.
    } finally {
      setLoading(false)
    }
  }, [kind])

  const markSeen = useCallback(async () => {
    try {
      await AsyncStorage.setItem(SEEN_KEYS[kind], String(Date.now()))
    } catch {
      // Not critical.
    }
    setUnread(0)
    emitUnread(0)
  }, [kind])

  // Picking another line on Home: reload the bell and listen to that line.
  const lineId = useLineId()
  // Keep the bell current without reopening the app: check on start, every
  // minute while the app is in front (the live feed covers the rest), and whenever it returns from the
  // background.
  useEffect(() => {
    void refresh()
    void registerForPush()
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh()
    }, 60_000)
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh()
    })
    // A push arrived while the app is open, or another part of the app asked for a reload.
    const unsubscribeRefresh = subscribeInboxRefresh(() => void refresh())

    // Live: reload within a second or two when this customer's own records change.
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null
    ;(async () => {
      const { data: auth } = await supabase.auth.getUser()
      if (!auth.user || cancelled) return
      if (kind === 'technician') {
        // Jobs taken, finished or signed off; messages are picked up by the 20 second check.
        channel = supabase
          .channel(`tech-inbox-${auth.user.id}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'repair_records' }, () => requestInboxRefresh())
          // New chat messages on my jobs (row-level security sends only those): banner at once.
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ticket_messages' }, () => requestInboxRefresh())
          .subscribe()
        return
      }
      const { data: client } = await supabase.from('clients').select('id').match(await lineMatch(auth.user.id)).limit(1).maybeSingle()
      if (!client || cancelled) return
      let next = supabase.channel(`inbox-${client.id}-${Date.now()}`)
      for (const table of ['payment_submissions', 'payments', 'billing', 'service_requests', 'repair_records']) {
        next = next.on('postgres_changes', { event: '*', schema: 'public', table, filter: `client_id=eq.${client.id}` }, () =>
          requestInboxRefresh(),
        )
      }
      next = next.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'referral_withdrawals', filter: `referrer_client_id=eq.${client.id}` },
        () => requestInboxRefresh(),
      )
      // Replies from the technician or support (row-level security sends only mine): banner at once.
      next = next.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ticket_messages' }, () =>
        requestInboxRefresh(),
      )
      channel = next.subscribe()
    })().catch(() => {})

    return () => {
      cancelled = true
      clearInterval(timer)
      sub.remove()
      unsubscribeRefresh()
      if (channel) void supabase.removeChannel(channel)
    }
  }, [refresh, kind, lineId])

  return { items, unread, loading, refresh, markSeen }
}

export function NotificationsInbox({
  visible,
  onClose,
  items,
  loading,
  emptyText = 'Payment updates, plan changes and bill reminders will show up here.',
}: {
  visible: boolean
  onClose: () => void
  items: InboxItem[]
  loading: boolean
  emptyText?: string
}) {
  const insets = useSafeAreaInsets()
  const router = useRouter()

  function open(item: InboxItem) {
    if (!item.href) return
    onClose()
    router.push(item.href as never)
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
          <View style={styles.header}>
            <Text style={styles.title}>Notifications</Text>
            <Pressable onPress={onClose} style={styles.close} accessibilityLabel="Close notifications">
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
            {items.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="notifications-off-outline" size={34} color={colors.muted} />
                <Text style={styles.emptyTitle}>{loading ? 'Loading…' : 'Nothing new'}</Text>
                <Text style={styles.emptyText}>{emptyText}</Text>
              </View>
            ) : (
              items.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => open(item)}
                  disabled={!item.href}
                  accessibilityRole={item.href ? 'button' : undefined}
                  accessibilityLabel={`${item.title}. ${item.body}`}
                  style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
                >
                  <View style={[styles.itemIcon, { backgroundColor: TONE[item.tone] + '22' }]}>
                    <Ionicons name={item.icon} size={20} color={TONE[item.tone]} />
                  </View>
                  <View style={styles.itemText}>
                    <Text style={styles.itemTitle}>{item.title}</Text>
                    <Text style={styles.itemBody}>{item.body}</Text>
                    <Text style={styles.itemWhen}>{when(item.at)}</Text>
                  </View>
                  {item.href ? <Ionicons name="chevron-forward" size={16} color={colors.muted} style={{ alignSelf: 'center' }} /> : null}
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(2, 6, 12, 0.6)' },
  dismiss: { flex: 1 },
  sheet: {
    maxHeight: '78%',
    backgroundColor: colors.panel,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
    ...shadows.card,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, gap: 10 },
  item: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: radii.md,
    backgroundColor: colors.cardLight,
    borderWidth: 1,
    borderColor: colors.line,
  },
  itemIcon: { width: 40, height: 40, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  itemText: { flex: 1 },
  itemTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
  itemBody: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 3 },
  itemWhen: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: 6, opacity: 0.8 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 20 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 12 },
  emptyText: { color: colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 6 },
})
