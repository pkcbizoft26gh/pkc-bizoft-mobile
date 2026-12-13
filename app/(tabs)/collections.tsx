import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, radii, spacing, type } from '../../constants/theme'
import { supabase } from '@/lib/supabase'
import { friendlyError } from '@/lib/errors'
import { queuedCollections } from '@/lib/collectQueue'
import { StaffReferralCard } from '@/components/StaffReferralCard'
import { AttendanceCard } from '@/components/AttendanceCard'
import { hasFeature, useBusiness } from '@/lib/business'

// What the collector sent in the last 7 days and where each one is, plus the cash
// they hold that is not remitted yet. "Remit" hands all of it to Accounting as one
// remittance; Accounting counts it and marks it received (or short).

type Remittance = {
  id: string
  amount: number
  payments: number
  status: 'submitted' | 'received' | 'short'
  received_amount: number | null
  note: string | null
  created_at: string
}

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
}

const peso = (n: unknown) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const phDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

export default function CollectionsScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const biz = useBusiness()
  const [rows, setRows] = useState<Row[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [unremitted, setUnremitted] = useState({ payments: 0, amount: 0 })
  const [remits, setRemits] = useState<Remittance[]>([])
  const [remitting, setRemitting] = useState(false)

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true)
    setError('')
    try {
      const [{ data, error: rpcError }, { data: held }, { data: history }] = await Promise.all([
        supabase.rpc('my_collections', { p_days: 7 }),
        supabase.rpc('my_unremitted'),
        supabase
          .from('collector_remittances')
          .select('id, amount, payments, status, received_amount, note, created_at')
          .order('created_at', { ascending: false })
          .limit(10),
      ])
      if (rpcError) throw rpcError
      setRows((data || []) as Row[])
      const h = (Array.isArray(held) ? held[0] : held) as { payments?: number; amount?: number } | null
      setUnremitted({ payments: Number(h?.payments || 0), amount: Number(h?.amount || 0) })
      setRemits((history || []) as Remittance[])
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
    const mine = rows.filter((r) => phDay(r.created_at) === day && !/reject/i.test(r.status || ''))
    return {
      count: mine.length,
      total: mine.reduce((sum, r) => sum + Number(r.amount || 0), 0),
    }
  }, [rows])

  async function remit() {
    const unsent = (await queuedCollections()).length
    Alert.alert(
      `Remit ${peso(unremitted.amount)}?`,
      `Hand ${peso(unremitted.amount)} cash (${unremitted.payments} payment${unremitted.payments === 1 ? '' : 's'}) to Accounting now. They count it and confirm.` +
        (unsent > 0 ? `

${unsent} payment${unsent === 1 ? ' is' : 's are'} still on your phone, not sent, so not included. Remit those later.` : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remit',
          onPress: async () => {
            setRemitting(true)
            try {
              const { error: rpcError } = await supabase.rpc('collector_remit')
              if (rpcError) throw rpcError
              await load()
              Alert.alert('Remitted', 'Give the cash to Accounting. You will see "Received" here once they count it.')
            } catch (err) {
              Alert.alert('Could not remit', friendlyError(err, 'Please try again.'))
            } finally {
              setRemitting(false)
            }
          },
        },
      ],
    )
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
          await supabase.auth.signOut()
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
        <Text style={styles.sumLabel}>NOT YET REMITTED</Text>
        <Text style={[styles.sumValue, { color: unremitted.amount > 0 ? colors.warning : colors.success }]}>{peso(unremitted.amount)}</Text>
        {unremitted.amount > 0 ? (
          <>
            <Text style={styles.reminder}>
              {unremitted.payments} payment{unremitted.payments === 1 ? '' : 's'}. Hand the cash to Accounting today and press Remit.
            </Text>
            <Pressable
              onPress={() => void remit()}
              disabled={remitting}
              style={[styles.remitBtn, remitting && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              <Text style={styles.remitText}>{remitting ? 'Remitting…' : `Remit ${peso(unremitted.amount)} to Accounting`}</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.sumMeta}>All your cash is remitted.</Text>
        )}
      </View>

      {remits.length > 0 && (
        <>
          <Text style={styles.section}>REMITTANCES</Text>
          {remits.map((r) => {
            const label =
              r.status === 'received'
                ? 'Received ✓'
                : r.status === 'short'
                  ? `Short — received ${peso(r.received_amount)}`
                  : 'Waiting for Accounting'
            const color = r.status === 'received' ? colors.success : r.status === 'short' ? colors.danger : colors.warning
            return (
              <View key={r.id} style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{peso(r.amount)}</Text>
                  <Text style={styles.meta}>
                    {new Date(r.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} · {r.payments} payment
                    {r.payments === 1 ? '' : 's'}
                  </Text>
                  {r.note ? <Text style={[styles.meta, { color: colors.danger }]}>{r.note}</Text> : null}
                </View>
                <Text style={[styles.status, { color }]}>{label}</Text>
              </View>
            )
          })}
          <Text style={styles.section}>PAYMENTS (LAST 7 DAYS)</Text>
        </>
      )}

      {loading ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : rows.length === 0 ? (
        <Text style={styles.empty}>Nothing collected in the last 7 days.</Text>
      ) : (
        rows.map((r) => {
          const status = String(r.status || 'Pending')
          const color = /verif/i.test(status) ? colors.success : /reject/i.test(status) ? colors.danger : colors.warning
          return (
            <View key={r.id} style={styles.row}>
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
                <Text style={[styles.status, { color }]}>{/verif/i.test(status) ? 'Checked' : /reject/i.test(status) ? 'Rejected' : 'Waiting'}</Text>
              </View>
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
  reminder: { ...type.caption, color: colors.warning, marginTop: spacing.sm },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: spacing.md },
  remitBtn: { marginTop: spacing.md, backgroundColor: colors.accent, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  remitText: { color: colors.bg, fontWeight: '900' },
  section: { ...type.eyebrow, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  row: {
    flexDirection: 'row', gap: spacing.md, backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1,
    borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.sm,
  },
  name: { ...type.heading, color: colors.text },
  meta: { ...type.caption, color: colors.muted, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '900', color: colors.text },
  status: { fontSize: 12, fontWeight: '800', marginTop: 2 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  error: { color: colors.danger, marginTop: spacing.md },
  signOut: { marginTop: spacing.xl, borderColor: colors.danger, borderWidth: 1, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  signOutText: { color: colors.danger, fontWeight: '800' },
  myPay: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 8, paddingHorizontal: 14, borderRadius: radii.round, borderWidth: 1, borderColor: colors.border },
  myPayText: { color: colors.accent, fontWeight: '800', letterSpacing: 1, fontSize: 12 },
})
