import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as ImagePicker from 'expo-image-picker'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, spacing, type } from '../../constants/theme'
import { supabase } from '@/lib/supabase'
import { photoBytes } from '@/lib/photoBytes'
import { friendlyError } from '@/lib/errors'
import { queuedCollections } from '@/lib/collectQueue'
import { Alert } from '@/components/AppAlert'
import { StaffReferralCard } from '@/components/StaffReferralCard'
import { AttendanceCard } from '@/components/AttendanceCard'
import { hasFeature, useBusiness } from '@/lib/business'

// What the collector sent in the last 7 days and where each one is. Each collected
// bill is remitted ONE AT A TIME: hand the cash to Accounting, press Remit on that
// bill and take a photo of the money. Accounting sees the photo and verifies that
// bill. (No more one big "Remit all" button.)

type Row = {
  id: string
  created_at: string
  customer_name: string | null
  bill_id: string | null
  amount: number
  paid_by: string | null
  status: string | null
  reject_reason: string | null
  receipt_number: string | null
  client_id: string | null
  remit_at: string | null
  remit_proof_path: string | null
}

const peso = (n: unknown) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const phDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

const isVerified = (s: string | null) => /verif/i.test(s || '')
const isRejected = (s: string | null) => /reject/i.test(s || '')

export default function CollectionsScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const biz = useBusiness()
  const [rows, setRows] = useState<Row[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true)
    setError('')
    try {
      const { data, error: rpcError } = await supabase.rpc('my_collections', { p_days: 7 })
      if (rpcError) throw rpcError
      setRows((data || []) as Row[])
    } catch (err) {
      setError(friendlyError(err, 'Could not load your collections. Pull down to try again.'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => {
      const meta = (data.user?.user_metadata || {}) as { full_name?: string }
      setName(meta.full_name || data.user?.email || '')
    })
  }, [])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const today = useMemo(() => {
    const day = phDay(new Date().toISOString())
    const mine = rows.filter((r) => phDay(r.created_at) === day && !isRejected(r.status))
    return {
      count: mine.length,
      total: mine.reduce((sum, r) => sum + Number(r.amount || 0), 0),
    }
  }, [rows])

  const toRemit = useMemo(
    () => rows.filter((r) => !isVerified(r.status) && !isRejected(r.status) && !r.remit_at).length,
    [rows],
  )

  async function remitBill(row: Row) {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync()
      if (!permission.granted) {
        Alert.alert('Camera needed', 'Allow the camera to take the remit photo.')
        return
      }
      // Camera only: a photo from the gallery could be an old one.
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 })
      if (result.canceled || !result.assets?.[0]?.uri) return

      setBusyId(row.id)
      const { data: session } = await supabase.auth.getSession()
      const uid = session.session?.user.id
      if (!uid) throw new Error('Your session ended. Sign in again, then retry.')
      if (!row.client_id) throw new Error('This bill is missing its customer. Pull down to refresh, then retry.')
      const bytes = await photoBytes(result.assets[0].uri, 1600, 0.7)
      const path = `${uid}/${row.client_id}/remit-${row.id}-${Date.now()}.jpg`
      const up = await supabase.storage.from('payment-proofs').upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
      if (up.error) throw up.error
      const { error: rpcError } = await supabase.rpc('set_remit_proof', { p_submission: row.id, p_path: path })
      if (rpcError) throw rpcError
      Alert.alert('Remit sent', 'Accounting can now see your photo and verify this bill.')
      await load()
    } catch (err) {
      Alert.alert('Could not send the remit', friendlyError(err, 'Please try again.'))
    } finally {
      setBusyId(null)
    }
  }

  async function signOut() {
    const waiting = (await queuedCollections()).length
    Alert.alert(
      'Sign out?',
      waiting > 0
        ? `${waiting} payment${waiting === 1 ? ' is' : 's are'} still on this phone, not sent. They stay here and go out when you sign in again with signal. Sign out anyway?`
        : 'You will need to log in again to use the app.',
      [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await supabase.auth.signOut({ scope: 'local' })
          router.replace('/login')
        },
      },
      ],
    )
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: insets.top + spacing.md, paddingBottom: 120, paddingHorizontal: spacing.lg }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={colors.accent} />}
    >
      <Text style={styles.eyebrow}>COLLECTOR{name ? ` · ${name.toUpperCase()}` : ''}</Text>
      <Text style={styles.title}>My collections</Text>
      {hasFeature('hr', biz) ? (
        <Pressable onPress={() => router.push('/my-pay')} style={({ pressed }) => [styles.myPay, pressed && { opacity: 0.7 }]}>
          <Text style={styles.myPayText}>MY PAY ›</Text>
        </Pressable>
      ) : null}

      <View style={{ marginBottom: spacing.lg }}>
        <AttendanceCard />
      </View>

      <View style={styles.summary}>
        <Text style={styles.sumLabel}>TODAY</Text>
        <Text style={styles.sumValue}>{peso(today.total)}</Text>
        <Text style={styles.sumMeta}>
          {today.count} payment{today.count === 1 ? '' : 's'}
        </Text>
        <View style={styles.divider} />
        <Text style={styles.sumLabel}>STILL TO REMIT</Text>
        <Text style={[styles.sumValue, { color: toRemit > 0 ? colors.warning : colors.success }]}>
          {toRemit} bill{toRemit === 1 ? '' : 's'}
        </Text>
        <Text style={styles.sumMeta}>
          {toRemit > 0
            ? 'Hand the cash to Accounting, then press Remit on each bill below and take a photo of it.'
            : 'All your collected cash is remitted.'}
        </Text>
      </View>

      <Text style={styles.section}>COLLECTED (LAST 7 DAYS)</Text>

      {loading ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : rows.length === 0 ? (
        <Text style={styles.empty}>Nothing collected in the last 7 days.</Text>
      ) : (
        rows.map((r) => {
          const verified = isVerified(r.status)
          const rejected = isRejected(r.status)
          const remitted = !!r.remit_at
          const canRemit = !verified && !rejected && !remitted
          const working = busyId === r.id
          const statusColor = verified ? colors.success : rejected ? colors.danger : remitted ? colors.accent : colors.warning
          const statusText = verified ? 'Checked' : rejected ? 'Rejected' : remitted ? 'Remit sent' : 'Waiting'
          return (
            <View key={r.id} style={styles.card}>
              <View style={styles.rowTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {r.customer_name || 'Customer'}
                  </Text>
                  <Text style={styles.meta} numberOfLines={2}>
                    {[r.bill_id, r.paid_by ? `paid by ${r.paid_by}` : null, new Date(r.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {r.reject_reason ? <Text style={[styles.meta, { color: colors.danger }]}>{r.reject_reason}</Text> : null}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.amount}>{peso(r.amount)}</Text>
                  <Text style={[styles.status, { color: statusColor }]}>{statusText}</Text>
                </View>
              </View>

              {canRemit && (
                <Pressable
                  onPress={() => void remitBill(r)}
                  disabled={working}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.remitBtn, (pressed || working) && { opacity: 0.6 }]}
                >
                  {working ? (
                    <ActivityIndicator size="small" color={colors.bg} />
                  ) : (
                    <Ionicons name="camera-outline" size={16} color={colors.bg} />
                  )}
                  <Text style={styles.remitText}>{working ? 'Sending…' : 'Remit'}</Text>
                </Pressable>
              )}

              {remitted && !verified && (
                <>
                  <View style={styles.sentRow}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                    <Text style={styles.sentText}>Remit photo sent. Waiting for Accounting to verify.</Text>
                  </View>
                  <Pressable
                    onPress={() => void remitBill(r)}
                    disabled={working}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.remitBtn, styles.remitBtnGhost, (pressed || working) && { opacity: 0.6 }]}
                  >
                    {working ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <Ionicons name="camera-outline" size={16} color={colors.accent} />
                    )}
                    <Text style={[styles.remitText, styles.remitTextGhost]}>{working ? 'Sending…' : 'Retake remit photo'}</Text>
                  </Pressable>
                </>
              )}
            </View>
          )
        })
      )}

      <View style={{ marginTop: spacing.lg }}>
        <StaffReferralCard />
      </View>

      <Pressable onPress={() => void signOut()} style={styles.signOut}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  eyebrow: { ...type.eyebrow, color: colors.accent },
  title: { ...type.title, color: colors.text, marginBottom: spacing.md },
  summary: {
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radii.lg,
    padding: spacing.lg, marginBottom: spacing.lg,
  },
  sumLabel: { ...type.eyebrow, color: colors.muted },
  sumValue: { ...type.display, color: colors.accent, marginTop: 4 },
  sumMeta: { color: colors.text, marginTop: 4 },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: spacing.md },
  section: { ...type.eyebrow, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  card: {
    backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1,
    borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.sm,
  },
  rowTop: { flexDirection: 'row', gap: spacing.md },
  name: { ...type.heading, color: colors.text },
  meta: { ...type.caption, color: colors.muted, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '900', color: colors.text },
  status: { fontSize: 12, fontWeight: '800', marginTop: 2 },
  remitBtn: {
    marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.accent, borderRadius: radii.md, paddingVertical: 12,
  },
  remitBtnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.accent },
  remitText: { color: colors.bg, fontWeight: '800' },
  remitTextGhost: { color: colors.accent },
  sentRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  sentText: { flex: 1, ...type.caption, color: colors.success, fontWeight: '700' },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  error: { color: colors.danger, marginTop: spacing.md },
  signOut: { marginTop: spacing.xl, borderColor: colors.danger, borderWidth: 1, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  signOutText: { color: colors.danger, fontWeight: '800' },
  myPay: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 8, paddingHorizontal: 14, borderRadius: radii.round, borderWidth: 1, borderColor: colors.border },
  myPayText: { color: colors.accent, fontWeight: '800', letterSpacing: 1, fontSize: 12 },
})
