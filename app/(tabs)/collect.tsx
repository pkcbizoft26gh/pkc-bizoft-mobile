import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useFocusEffect } from 'expo-router'

import { colors, radii, spacing, type } from '../../constants/theme'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { OFFLINE_CUSTOMER_LIST_KEY, supabase } from '@/lib/supabase'
import { useConnection } from '@/lib/connection'
import { friendlyError } from '@/lib/errors'
import { getCurrentCoords } from '@/lib/location'
import {
  discardCollection,
  flushCollections,
  keepPhoto,
  newRef,
  queueCollection,
  queuedCollections,
  type Collection,
} from '@/lib/collectQueue'
import { filterBills, type Schedule } from '@/lib/collectFilter'
import { flushVisits, logVisit, OUTCOME_LABEL, type VisitOutcome } from '@/lib/visitQueue'

// Collector home: find the customer (search, or the unpaid list by area), take the
// cash, photograph the signed receipt, send. Accounting checks every payment when
// the cash is handed in; the customer gets a text right away.

type OpenBill = {
  billing_id: string
  bill_id: string | null
  client_id: string
  customer_name: string | null
  account_id: string | null
  area: string | null
  address: string | null
  mobile_number: string | null
  balance: number
  pending: number
  due_date: string | null
  days_overdue: number
  stage: string | null
  last_visit_outcome?: VisitOutcome | null
  last_visit_at?: string | null
  billing_schedule?: string | null
}

const SCHEDULE_LABEL: Record<Exclude<Schedule, 'all'>, string> = {
  mid_month: 'Mid-month',
  end_of_month: 'End of month',
}

const peso = (n: unknown) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const PAYERS = ['The customer', 'Family member', 'Neighbor']

// Today in the Philippines (UTC+8) as YYYY-MM-DD, to compare with a bill's due_date.
const todayPH = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

function dueText(due: string | null) {
  if (!due) return null
  const d = new Date(`${due.slice(0, 10)}T00:00:00`)
  return `Due ${d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}`
}

// The full unpaid list, saved each time it loads with signal, so a collector with
// no mobile data can still find the customer. Kept per signed-in collector, only
// the fields needed to find and collect (no mobile numbers), for 3 days at most,
// and removed at sign-out (lib/supabase.ts).
const LIST_KEY = OFFLINE_CUSTOMER_LIST_KEY
const LIST_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
type SavedList = { userId: string; at: string; bills: OpenBill[] }

async function saveList(bills: OpenBill[]) {
  const { data } = await supabase.auth.getSession()
  const userId = data.session?.user.id
  if (!userId) return
  const slim = bills.map((bill) => ({ ...bill, mobile_number: null }))
  await AsyncStorage.setItem(LIST_KEY, JSON.stringify({ userId, at: new Date().toISOString(), bills: slim } satisfies SavedList)).catch(() => {})
}

async function savedList(): Promise<SavedList | null> {
  const { data } = await supabase.auth.getSession()
  const raw = await AsyncStorage.getItem(LIST_KEY).catch(() => null)
  if (!raw) return null
  try {
    const list = JSON.parse(raw) as SavedList
    const fresh = Date.now() - new Date(list.at).getTime() < LIST_MAX_AGE_MS
    if (list.userId !== data.session?.user.id || !fresh) {
      await AsyncStorage.removeItem(LIST_KEY).catch(() => {})
      return null
    }
    return list
  } catch {
    return null
  }
}

function matches(bill: OpenBill, term: string) {
  const t = term.trim().toLowerCase()
  if (!t) return true
  return [bill.customer_name, bill.account_id, bill.area, bill.address, bill.bill_id, bill.mobile_number]
    .some((v) => String(v || '').toLowerCase().includes(t))
}

export default function CollectScreen() {
  const insets = useSafeAreaInsets()
  const { isOnline, setOfflineWorkAvailable, workingOffline, continueOffline } = useConnection()

  // Collecting works with no signal (saved list + queued payments), so the "No Internet"
  // pop-up must not block this screen (PKC 2026-12-15): step aside by itself while it is open.
  const [focused, setFocused] = useState(false)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      setOfflineWorkAvailable(true)
      return () => {
        setFocused(false)
        setOfflineWorkAvailable(false)
      }
    }, [setOfflineWorkAvailable]),
  )
  useEffect(() => {
    if (focused && !isOnline && !workingOffline) continueOffline()
  }, [focused, isOnline, workingOffline, continueOffline])

  const [bills, setBills] = useState<OpenBill[]>([])
  const [search, setSearch] = useState('')
  const [schedule, setSchedule] = useState<Schedule>('all')
  // Under Mid-month or End of month: show the bills that are not due yet instead of the due ones.
  const [notDue, setNotDue] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [queue, setQueue] = useState<Collection[]>([])
  // When the list shown is the copy saved on the phone (no signal): when it was saved.
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const [picked, setPicked] = useState<OpenBill | null>(null)
  const [amount, setAmount] = useState('')
  const [paidBy, setPaidBy] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [ref, setRef] = useState('')
  const [sending, setSending] = useState(false)
  const [formError, setFormError] = useState('')
  const [visitNote, setVisitNote] = useState('')
  const [tagging, setTagging] = useState<VisitOutcome | null>(null)

  const load = useCallback(async (term: string, pull = false) => {
    if (pull) setRefreshing(true)
    setLoadError('')
    try {
      const { data, error } = await supabase.rpc('collector_open_bills', { p_search: term.trim() || null, p_limit: 1000 })
      if (error) throw error
      const rows = (data || []) as OpenBill[]
      setBills(rows)
      setSavedAt(null)
      if (!term.trim()) void saveList(rows)
    } catch (error) {
      // No signal: search the copy saved on the phone instead.
      const saved = await savedList()
      if (saved) {
        setBills(saved.bills.filter((bill) => matches(bill, term)))
        setSavedAt(saved.at)
      } else {
        setLoadError(friendlyError(error, 'Could not load the unpaid list. Pull down to try again.'))
      }
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  const refreshQueue = useCallback(async () => setQueue(await queuedCollections()), [])

  // Search as the collector types (a short pause so each letter is not a request).
  const firstLoad = useRef(true)
  useEffect(() => {
    const delay = firstLoad.current ? 0 : 350
    firstLoad.current = false
    const timer = setTimeout(() => void load(search), delay)
    return () => clearTimeout(timer)
  }, [search, load])

  // Anything kept on the phone goes out as soon as there is signal again.
  useEffect(() => {
    void refreshQueue()
    if (!isOnline) return
    void flushCollections().then(async (result) => {
      await refreshQueue()
      if (result.sent > 0) void load(search)
    })
    void flushVisits().then((sent) => {
      if (sent > 0) void load(search)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline])

  const searching = Boolean(search.trim())

  // The browse list hides "not due yet" bills unless asked for; a search shows everything it matches.
  const { rows: shown, counts: scheduleCounts, dueCount, notDueCount } = useMemo(
    () => filterBills(bills, { schedule, notDue, searching, today: todayPH() }),
    [bills, schedule, notDue, searching],
  )

  const sections = useMemo(() => {
    const groups = new Map<string, OpenBill[]>()
    for (const bill of shown) {
      const key = (bill.area || 'No area').trim()
      groups.set(key, [...(groups.get(key) || []), bill])
    }
    return [...groups.entries()]
  }, [shown])

  function open(bill: OpenBill) {
    // Offline, the saved list doesn't know about cash already kept on this phone.
    const onPhone = queue.find((item) => item.billingId === bill.billing_id)
    if (onPhone) {
      Alert.alert(
        'Already collected',
        `You already collected ${peso(onPhone.amount)} for this bill. It is saved on your phone and sends when you have signal. Do not collect it twice.`,
      )
      return
    }
    if (Number(bill.pending) > 0) {
      Alert.alert(
        'Already waiting',
        `A payment of ${peso(bill.pending)} for this bill is already waiting for Accounting. Do not collect it twice.`,
      )
      return
    }
    setPicked(bill)
    setAmount(String(Number(bill.balance)))
    setPaidBy('')
    setPhoto(null)
    setRef(newRef())
    setFormError('')
    setVisitNote('')
  }

  // Went to the house but did not collect: tag the visit so Accounting and the next
  // collector know. Works with no signal (sent later).
  async function tagVisit(outcome: VisitOutcome) {
    if (!picked || tagging || sending) return
    setTagging(outcome)
    setFormError('')
    try {
      const coords = await getCurrentCoords()
      const { data: session } = await supabase.auth.getSession()
      const ownerId = session.session?.user.id
      if (!ownerId) throw new Error('Your session ended. Sign in again.')
      const result = await logVisit({
        ownerId,
        billingId: picked.billing_id,
        outcome,
        note: visitNote.trim() || null,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        visitedAt: new Date().toISOString(),
      })
      const name = picked.customer_name || 'the customer'
      // Show it on the list right away.
      setBills((rows) =>
        rows.map((b) => (b.client_id === picked.client_id ? { ...b, last_visit_outcome: outcome, last_visit_at: new Date().toISOString() } : b)),
      )
      setPicked(null)
      Alert.alert(
        result === 'sent' ? 'Visit saved' : 'Saved on your phone',
        `${OUTCOME_LABEL[outcome]} for ${name}.${result === 'saved' ? ' It sends when you have signal.' : ''}`,
      )
    } catch (error) {
      setFormError(friendlyError(error, 'Could not save the visit. Try again.'))
    } finally {
      setTagging(null)
    }
  }

  async function takePhoto() {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync()
      if (!permission.granted) {
        setFormError('Allow the camera to take the receipt photo.')
        return
      }
      // Camera only: a photo from the gallery could be an old one.
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 })
      if (result.canceled || !result.assets?.[0]?.uri) return
      setPhoto(await keepPhoto(result.assets[0].uri, ref))
      setFormError('')
    } catch {
      setFormError('Could not open the camera.')
    }
  }

  async function send() {
    if (!picked || sending) return
    const value = Math.round(Number(amount.replace(/,/g, '')) * 100) / 100
    if (!Number.isFinite(value) || value <= 0) return setFormError('Enter the amount you received.')
    if (value > Number(picked.balance)) return setFormError(`Only ${peso(picked.balance)} is owed on this bill.`)
    if (!paidBy.trim()) return setFormError('Who paid? Pick one or type a name.')
    if (!photo) return setFormError('Take a photo of the signed receipt first.')

    setSending(true)
    setFormError('')
    try {
      const coords = await getCurrentCoords()
      const { data: session } = await supabase.auth.getSession()
      const ownerId = session.session?.user.id
      if (!ownerId) throw new Error('Your session ended. Sign in again before sending.')
      const result = await queueCollection({
        ref,
        ownerId,
        billingId: picked.billing_id,
        clientId: picked.client_id,
        billRef: picked.bill_id,
        customerName: picked.customer_name,
        amount: value,
        paidBy: paidBy.trim(),
        photo,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        capturedAt: new Date().toISOString(),
      })
      await refreshQueue()
      const name = picked.customer_name || 'The customer'
      setPicked(null)
      if (result.refused.length > 0) {
        Alert.alert('Not accepted', result.refused.join('\n\n'))
      } else if (result.offline) {
        Alert.alert('Saved on your phone', `No signal right now. ${peso(value)} from ${name} will be sent automatically once you are back online.`)
      } else {
        Alert.alert('Sent', `${peso(value)} from ${name} was sent to Accounting. The customer gets a text. Hand in the cash today.`)
      }
      void load(search)
    } catch (error) {
      setFormError(friendlyError(error, 'Could not save this payment. Try again.'))
    } finally {
      setSending(false)
    }
  }

  function removeRefused(item: Collection) {
    Alert.alert(
      'Remove from your phone?',
      `${item.customerName || 'This payment'} (${peso(item.amount)}) was not accepted: ${item.lastError}\n\nGive the cash to Accounting and tell them why.`,
      [
        { text: 'Keep', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void discardCollection(item.ref).then(refreshQueue) },
      ],
    )
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>COLLECTOR</Text>
          <Text style={styles.title}>Collect cash</Text>
        </View>
        <View style={[styles.dot, { backgroundColor: isOnline ? colors.success : colors.danger }]} />
        <Text style={[styles.online, { color: isOnline ? colors.success : colors.danger }]}>{isOnline ? 'ONLINE' : 'OFFLINE'}</Text>
      </View>

      {savedAt ? (
        <Text style={styles.savedNote}>
          📴 No signal. Showing the list saved at{' '}
          {new Date(savedAt).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Payments you take now send when you have signal.
        </Text>
      ) : null}

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Customer name, account, area or bill"
          placeholderTextColor={colors.muted}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          returnKeyType="search"
        />
        {search ? (
          <Pressable onPress={() => setSearch('')} hitSlop={10}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      {/* Filter the unpaid list by billing cycle, so a collector can work one schedule at a time. */}
      <View style={styles.filterRow}>
        {(['all', 'mid_month', 'end_of_month'] as Schedule[]).map((key) => (
          <Pressable
            key={key}
            onPress={() => {
              setSchedule(key)
              setNotDue(false)
            }}
            style={[styles.filterChip, schedule === key && styles.filterChipOn]}
          >
            <Text style={[styles.filterChipText, schedule === key && { color: colors.bg }]}>
              {key === 'all' ? `All (${scheduleCounts.all})` : `${SCHEDULE_LABEL[key]} (${scheduleCounts[key]})`}
            </Text>
          </Pressable>
        ))}
      </View>
      {!searching && schedule !== 'all' ? (
        <View style={styles.filterRow}>
          {[false, true].map((later) => (
            <Pressable
              key={String(later)}
              onPress={() => setNotDue(later)}
              style={[styles.filterChip, notDue === later && styles.filterChipOn]}
            >
              <Text style={[styles.filterChipText, notDue === later && { color: colors.bg }]}>
                {later ? `Not yet due (${notDueCount})` : `Due or overdue (${dueCount})`}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {!searching ? (
        <Text style={styles.filterHint}>
          {schedule === 'all'
            ? 'Showing bills due or overdue. For bills not due yet, pick Mid-month or End of month, or search a name.'
            : notDue
              ? `Showing ${SCHEDULE_LABEL[schedule].toLowerCase()} bills that are not due yet.`
              : `Showing ${SCHEDULE_LABEL[schedule].toLowerCase()} bills due or overdue.`}
        </Text>
      ) : null}

      {queue.length > 0 && (
        <View style={styles.queueCard}>
          <Text style={styles.queueTitle}>
            {queue.length} payment{queue.length === 1 ? '' : 's'} on your phone, not sent yet
          </Text>
          {queue.map((item) => (
            <Pressable key={item.ref} onPress={() => item.lastError && removeRefused(item)} style={styles.queueRow}>
              <Text style={styles.queueText} numberOfLines={1}>
                {item.customerName || 'Customer'} · {peso(item.amount)}
              </Text>
              <Text style={[styles.queueState, item.lastError ? { color: colors.danger } : null]}>
                {item.lastError ? 'Not accepted (tap)' : 'Waiting for signal'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <ScrollView
        contentContainerStyle={{ paddingBottom: 120 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(search, true)} tintColor={colors.accent} />}
      >
        {loading ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
        ) : loadError ? (
          <Text style={styles.error}>{loadError}</Text>
        ) : sections.length === 0 ? (
          <Text style={styles.empty}>
            {search
              ? 'No unpaid bill matches that.'
              : bills.length > 0
                ? schedule !== 'all'
                  ? `No ${SCHEDULE_LABEL[schedule].toLowerCase()} bills ${notDue ? 'waiting for their due date' : 'due right now'}.`
                  : 'Nothing due right now. For bills not due yet, pick Mid-month or End of month.'
                : 'No unpaid bills. Nice work!'}
          </Text>
        ) : (
          sections.map(([area, rows]) => (
            <View key={area}>
              <Text style={styles.area}>
                {area} · {rows.length}
              </Text>
              {rows.map((bill) => (
                <Pressable key={bill.billing_id} onPress={() => open(bill)} style={({ pressed }) => [styles.bill, pressed && { opacity: 0.7 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name} numberOfLines={1}>
                      {bill.customer_name || 'Unnamed customer'}
                    </Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {[dueText(bill.due_date), bill.address].filter(Boolean).join(' · ')}
                    </Text>
                    {bill.last_visit_outcome && bill.last_visit_at ? (
                      <Text style={styles.visitTag} numberOfLines={1}>
                        {bill.last_visit_outcome === 'no_answer' ? '🚪' : '🙅'} {OUTCOME_LABEL[bill.last_visit_outcome]} ·{' '}
                        {new Date(bill.last_visit_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}
                      </Text>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.owed}>{peso(bill.balance)}</Text>
                    {Number(bill.pending) > 0 ? (
                      <Text style={[styles.late, { color: colors.warning }]}>Waiting for Accounting</Text>
                    ) : bill.days_overdue > 0 ? (
                      <Text style={styles.late}>{bill.days_overdue} day{bill.days_overdue === 1 ? '' : 's'} late</Text>
                    ) : bill.due_date && bill.due_date.slice(0, 10) <= todayPH() ? (
                      <Text style={[styles.late, { color: colors.warning }]}>
                        {bill.due_date.slice(0, 10) === todayPH() ? 'Due today' : 'Due'}
                      </Text>
                    ) : (
                      <Text style={[styles.late, { color: colors.muted }]}>Not due yet</Text>
                    )}
                  </View>
                </Pressable>
              ))}
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={Boolean(picked)} transparent animationType="slide" onRequestClose={() => !sending && setPicked(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <ScrollView style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} keyboardShouldPersistTaps="handled">
            <Text style={styles.sheetTitle}>{picked?.customer_name || 'Customer'}</Text>
            <Text style={styles.meta}>
              {[picked?.bill_id, picked?.address].filter(Boolean).join(' · ')}
            </Text>
            <Text style={[styles.owed, { marginTop: spacing.sm }]}>Owes {peso(picked?.balance)}</Text>

            <Text style={styles.label}>Amount received (₱)</Text>
            <TextInput style={styles.input} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />

            <Text style={styles.label}>Who paid?</Text>
            <View style={styles.chips}>
              {PAYERS.map((p) => (
                <Pressable key={p} onPress={() => setPaidBy(p)} style={[styles.chip, paidBy === p && styles.chipOn]}>
                  <Text style={[styles.chipText, paidBy === p && { color: colors.bg }]}>{p}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={paidBy}
              onChangeText={setPaidBy}
              placeholder="Or type a name (e.g. Maria, his wife)"
              placeholderTextColor={colors.muted}
              maxLength={80}
            />

            <Text style={styles.label}>Photo of the signed receipt</Text>
            {photo ? (
              <Pressable onPress={() => void takePhoto()}>
                <Image source={{ uri: photo }} style={styles.photo} />
                <Text style={styles.retake}>Tap to take it again</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => void takePhoto()} style={styles.cameraBtn}>
                <Ionicons name="camera" size={22} color={colors.accent} />
                <Text style={styles.cameraText}>Capture proof of payment</Text>
              </Pressable>
            )}
            <Text style={styles.hint}>The location and time are added automatically.</Text>

            {formError ? <Text style={styles.error}>{formError}</Text> : null}

            <View style={styles.actions}>
              <Pressable onPress={() => setPicked(null)} disabled={sending} style={[styles.btn, styles.btnGhost]}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void send()} disabled={sending} style={[styles.btn, styles.btnMain, sending && { opacity: 0.6 }]}>
                {sending ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.btnMainText}>Send proof</Text>}
              </Pressable>
            </View>

            <Text style={styles.label}>No payment?</Text>
            <TextInput
              style={styles.input}
              value={visitNote}
              onChangeText={setVisitNote}
              placeholder="Note (optional): e.g. will pay on the 30th"
              placeholderTextColor={colors.muted}
              maxLength={300}
            />
            <View style={[styles.actions, { marginTop: spacing.sm }]}>
              {(['no_payment', 'no_answer'] as VisitOutcome[]).map((o) => (
                <Pressable
                  key={o}
                  onPress={() => void tagVisit(o)}
                  disabled={Boolean(tagging) || sending}
                  style={[styles.btn, styles.btnGhost, tagging && tagging !== o && { opacity: 0.5 }]}
                >
                  {tagging === o ? (
                    <ActivityIndicator color={colors.text} />
                  ) : (
                    <Text style={styles.btnGhostText}>{o === 'no_answer' ? '🚪 ' : '🙅 '}{OUTCOME_LABEL[o]}</Text>
                  )}
                </Pressable>
              ))}
            </View>
            <Text style={styles.hint}>Use these when you went to the house but did not collect. The time and place are saved.</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md, gap: 6 },
  eyebrow: { ...type.eyebrow, color: colors.accent },
  title: { ...type.title, color: colors.text },
  dot: { width: 8, height: 8, borderRadius: 4 },
  online: { ...type.eyebrow },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.input,
    borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, marginBottom: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, paddingVertical: 12, fontSize: 15 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  filterChip: {
    borderColor: colors.border, borderWidth: 1, borderRadius: radii.round,
    paddingHorizontal: 14, paddingVertical: 7,
  },
  filterChipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  filterChipText: { color: colors.text, fontWeight: '700', fontSize: 13 },
  filterHint: { color: colors.muted, fontSize: 12, lineHeight: 16, marginBottom: spacing.md, marginTop: -spacing.xs },
  savedNote: {
    color: colors.warning,
    fontSize: 12,
    marginBottom: spacing.sm,
    lineHeight: 17,
  },
  queueCard: {
    backgroundColor: colors.card, borderColor: colors.warning, borderWidth: 1, borderRadius: radii.md,
    padding: spacing.md, marginBottom: spacing.md,
  },
  queueTitle: { ...type.heading, color: colors.warning, marginBottom: spacing.xs },
  queueRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, gap: spacing.sm },
  queueText: { color: colors.text, flex: 1 },
  queueState: { color: colors.muted, fontSize: 12 },
  area: { ...type.eyebrow, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  bill: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1,
    borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.sm, gap: spacing.md,
  },
  name: { ...type.heading, color: colors.text },
  meta: { ...type.caption, color: colors.muted, marginTop: 2 },
  owed: { fontSize: 16, fontWeight: '900', color: colors.accent },
  late: { fontSize: 12, fontWeight: '700', color: colors.danger, marginTop: 2 },
  visitTag: { fontSize: 12, fontWeight: '700', color: colors.warning, marginTop: 3 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  error: { color: colors.danger, marginTop: spacing.md },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    maxHeight: '92%', backgroundColor: colors.panel, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
    padding: spacing.lg, borderColor: colors.border, borderWidth: 1,
  },
  sheetTitle: { ...type.title, color: colors.text },
  label: { ...type.eyebrow, color: colors.muted, marginTop: spacing.lg, marginBottom: spacing.sm },
  input: {
    backgroundColor: colors.input, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: radii.sm,
    paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 16,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
  chip: { borderColor: colors.border, borderWidth: 1, borderRadius: radii.round, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontWeight: '700' },
  cameraBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderColor: colors.accent,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: radii.md, paddingVertical: 22, backgroundColor: colors.accentSoft,
  },
  cameraText: { color: colors.accent, fontWeight: '800', fontSize: 15 },
  photo: { width: '100%', height: 220, borderRadius: radii.md, backgroundColor: colors.input },
  retake: { ...type.caption, color: colors.muted, textAlign: 'center', marginTop: 4 },
  hint: { ...type.caption, color: colors.muted, marginTop: spacing.sm },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl, marginBottom: spacing.md },
  btn: { flex: 1, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  btnGhost: { borderColor: colors.border, borderWidth: 1 },
  btnGhostText: { color: colors.text, fontWeight: '800' },
  btnMain: { backgroundColor: colors.accent },
  btnMainText: { color: colors.bg, fontWeight: '900', fontSize: 15 },
})
