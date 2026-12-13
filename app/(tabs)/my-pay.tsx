// My pay (staff): own payslips from finalized payrolls, cash advances, and the cash advance request.
import { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii } from '@/constants/theme'
import { GlassCard } from '@/components/GlassCard'
import { useBusiness } from '@/lib/business'
import { supabase } from '@/lib/supabase'
import {
  advanceRoom, getPayslip, listMyAdvances, listMyPayslips, myEmployment, payslipRows, periodLabel, peso, requestAdvance,
  type Advance, type Payslip, type PayslipSummary,
} from '@/lib/hr'

const STATUS: Record<string, string> = {
  requested: 'Waiting for approval',
  approved: 'Approved: get the cash from accounting',
  released: 'Being repaid',
  paid_off: 'Paid off',
  rejected: 'Not approved',
  cancelled: 'Cancelled',
}

export default function MyPayScreen() {
  const router = useRouter()
  const business = useBusiness()
  const [slips, setSlips] = useState<PayslipSummary[]>([])
  const [advances, setAdvances] = useState<Advance[]>([])
  const [status, setStatus] = useState<string | null>(null)
  const [room, setRoom] = useState<number | null>(null)
  const [open, setOpen] = useState<Payslip | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [asking, setAsking] = useState(false)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!business?.id) return
    setLoading(true)
    setError('')
    try {
      const [s, a, emp, user] = await Promise.all([listMyPayslips(), listMyAdvances(), myEmployment(business.id), supabase.auth.getUser()])
      setSlips(s)
      setAdvances(a)
      setStatus(emp.status)
      const uid = user.data.user?.id
      setRoom(emp.status === 'regular' && uid ? await advanceRoom(business.id, uid) : null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your pay.')
    } finally {
      setLoading(false)
    }
  }, [business?.id])

  useFocusEffect(useCallback(() => { void load() }, [load]))

  async function openSlip(lineId: string) {
    try {
      setOpen(await getPayslip(lineId))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the payslip.')
    }
  }

  async function sendRequest() {
    const n = Number(amount.replace(/,/g, ''))
    if (!Number.isFinite(n) || n <= 0) return setError('Enter the amount.')
    if (!reason.trim()) return setError('Say what the cash advance is for.')
    if (!business?.id) return
    setBusy(true)
    setError('')
    try {
      await requestAdvance(business.id, n, reason.trim())
      setAsking(false)
      setAmount('')
      setReason('')
      setNotice('Sent. Accounting will approve or reject it; you will get a notification.')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the request.')
    } finally {
      setBusy(false)
    }
  }

  if (open) {
    const rows = payslipRows(open)
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Pressable onPress={() => setOpen(null)} style={styles.back}>
          <Ionicons name="chevron-back" size={18} color={colors.accent} />
          <Text style={styles.backText}>My pay</Text>
        </Pressable>
        <Text style={styles.eyebrow}>{open.business.toUpperCase()}</Text>
        <Text style={styles.title}>Payslip</Text>
        <Text style={styles.muted}>{periodLabel(open.period_start, open.period_end)} · paid {open.pay_date}</Text>
        <GlassCard style={styles.card}>
          {rows.map((r, i) => (
            <View key={`${r.label}-${i}`} style={styles.row}>
              <Text style={styles.rowLabel}>{r.label}</Text>
              <Text style={[styles.rowAmount, r.kind === 'deduction' && { color: colors.danger }]}>
                {r.kind === 'deduction' ? '−' : ''}{peso(Math.abs(r.amount))}
              </Text>
            </View>
          ))}
          <View style={[styles.row, styles.total]}>
            <Text style={styles.totalLabel}>Net pay</Text>
            <Text style={styles.totalAmount}>{peso(open.net)}</Text>
          </View>
        </GlassCard>
        {open.absent_dates.length > 0 ? <Text style={styles.muted}>Absent on: {open.absent_dates.join(', ')}</Text> : null}
        {open.advances.length > 0 ? (
          <Text style={styles.muted}>Cash advance still owed: {open.advances.map((a) => `${peso(a.balance)} (${a.reason})`).join(', ')}</Text>
        ) : null}
        <Text style={styles.muted}>Daily rate {peso(open.daily_rate)}. Ask accounting if something looks wrong.</Text>
      </ScrollView>
    )
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={colors.accent} />}
    >
      <Pressable onPress={() => router.back()} style={styles.back}>
        <Ionicons name="chevron-back" size={18} color={colors.accent} />
        <Text style={styles.backText}>Back</Text>
      </Pressable>
      <Text style={styles.eyebrow}>HR</Text>
      <Text style={styles.title}>My pay</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? <Text style={styles.ok}>{notice}</Text> : null}

      <Text style={styles.label}>Payslips</Text>
      {loading && slips.length === 0 ? <ActivityIndicator color={colors.accent} /> : null}
      {!loading && slips.length === 0 ? <Text style={styles.muted}>No payslips yet. They show here once accounting finalizes a payroll.</Text> : null}
      {slips.map((s) => (
        <Pressable key={s.lineId} onPress={() => void openSlip(s.lineId)}>
          <GlassCard style={styles.card}>
            <View style={styles.row}>
              <View>
                <Text style={styles.rowTitle}>{periodLabel(s.periodStart, s.periodEnd)}</Text>
                <Text style={styles.muted}>Paid {s.payDate}{s.status === 'paid' ? '' : ' (not yet marked paid)'}</Text>
              </View>
              <Text style={styles.totalAmount}>{peso(s.net)}</Text>
            </View>
          </GlassCard>
        </Pressable>
      ))}

      <Text style={styles.label}>Cash advances</Text>
      {advances.length === 0 ? <Text style={styles.muted}>None.</Text> : null}
      {advances.map((a) => (
        <GlassCard key={a.id} style={styles.card}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{peso(a.amount)} · {a.reason}</Text>
              <Text style={styles.muted}>
                {STATUS[a.status] || a.status}
                {a.balance != null ? ` · ${peso(a.balance)} left` : ''}
                {a.reject_reason ? ` · ${a.reject_reason}` : ''}
              </Text>
            </View>
          </View>
        </GlassCard>
      ))}

      {status === 'regular' ? (
        asking ? (
          <GlassCard style={styles.card}>
            <Text style={styles.rowTitle}>Request a cash advance</Text>
            <Text style={styles.muted}>You can ask for up to {peso(room ?? 0)}. It is taken from your next paydays.</Text>
            <TextInput style={styles.input} placeholder="Amount" placeholderTextColor={colors.muted} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
            <TextInput style={styles.input} placeholder="What it is for" placeholderTextColor={colors.muted} value={reason} onChangeText={setReason} maxLength={300} />
            <View style={styles.buttons}>
              <Pressable style={styles.secondary} onPress={() => setAsking(false)} disabled={busy}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
              <Pressable style={styles.primary} onPress={() => void sendRequest()} disabled={busy}><Text style={styles.primaryText}>{busy ? 'Sending…' : 'Send'}</Text></Pressable>
            </View>
          </GlassCard>
        ) : (
          <Pressable style={styles.primary} onPress={() => { setAsking(true); setNotice('') }} disabled={!room}>
            <Text style={styles.primaryText}>{room ? 'Request cash advance' : 'Cash advance limit reached'}</Text>
          </Pressable>
        )
      ) : status ? (
        <Text style={styles.muted}>Cash advances are for Regular staff only.</Text>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingTop: 54, paddingBottom: 120, gap: 10 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  backText: { color: colors.accent, fontWeight: '700' },
  eyebrow: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  title: { color: colors.text, fontSize: 26, fontWeight: '800' },
  label: { color: colors.text, fontSize: 15, fontWeight: '800', marginTop: 12 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  error: { color: colors.danger, fontSize: 14 },
  ok: { color: colors.success, fontSize: 14 },
  card: { padding: 14, borderRadius: radii.md, gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 4 },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  rowLabel: { color: colors.muted, fontSize: 14, flex: 1 },
  rowAmount: { color: colors.text, fontSize: 14, fontWeight: '700' },
  total: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 6, paddingTop: 10 },
  totalLabel: { color: colors.text, fontSize: 16, fontWeight: '800' },
  totalAmount: { color: colors.accent, fontSize: 16, fontWeight: '800' },
  input: { backgroundColor: colors.input, borderColor: colors.border, borderWidth: 1, borderRadius: radii.sm, color: colors.text, padding: 12, fontSize: 15 },
  buttons: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  primary: { backgroundColor: colors.accent, borderRadius: radii.sm, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center' },
  primaryText: { color: colors.bg, fontWeight: '800' },
  secondary: { borderColor: colors.border, borderWidth: 1, borderRadius: radii.sm, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center' },
  secondaryText: { color: colors.text, fontWeight: '700' },
})
