import { useCallback, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from 'expo-router'

import { supabase } from '@/lib/supabase'
import { peso } from '@/lib/billing'
import { GlassCard } from '@/components/GlassCard'
import { InstallRemit } from '@/components/InstallRemit'
import { colors } from '@/constants/theme'

// Top of the technician's Jobs screen: the cash installation fees they collected and have
// not remitted yet (no remit photo). Tap to see each job with its own Remit button.

type Row = { job_id: string; customer_name: string | null; amount: number; collected_at: string }

function daysAgo(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  return days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`
}

/** `refreshKey` reloads it (bump it when the jobs list reloads); `onChange` fires after a remit. */
export function CashToRemitBanner({ refreshKey, onChange }: { refreshKey?: number; onChange?: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_install_cash_to_remit')
    if (!error) setRows((data || []) as Row[])
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  if (rows.length === 0) return null

  // One job can have more than one cash payment; list each job once.
  const jobs = [...new Map(rows.map(r => [r.job_id, r])).values()]
  const total = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0)
  const oldest = rows[0]?.collected_at

  return (
    <GlassCard style={styles.card}>
      <Pressable onPress={() => setOpen(v => !v)} accessibilityRole="button" style={styles.head}>
        <Ionicons name="cash-outline" size={22} color={colors.warning} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Cash to remit: {peso(total)}</Text>
          <Text style={styles.sub}>
            From {jobs.length} installation{jobs.length === 1 ? '' : 's'}
            {oldest ? `, oldest ${daysAgo(oldest)}` : ''}. Hand it to Accounting and press Remit.
          </Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.warning} />
      </Pressable>

      {open
        ? jobs.map(job => (
            <View key={job.job_id} style={styles.job}>
              <Text style={styles.name}>{job.customer_name || 'Customer'}</Text>
              <InstallRemit
                jobId={job.job_id}
                refreshKey={refreshKey}
                onChange={() => {
                  void load()
                  onChange?.()
                }}
              />
            </View>
          ))
        : null}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: { marginBottom: 16, borderWidth: 1, borderColor: colors.warning },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: colors.warning, fontSize: 16, fontWeight: '900' },
  sub: { color: colors.warning, fontSize: 12, marginTop: 2, opacity: 0.9 },
  job: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.warning },
  name: { color: colors.text, fontWeight: '800', fontSize: 14 },
})
