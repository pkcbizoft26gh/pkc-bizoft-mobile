import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, spacing } from '../constants/theme'
import { supabase } from '@/lib/supabase'
import { friendlyError } from '@/lib/errors'
import { useBusiness } from '@/lib/business'
import { GlassCard } from '@/components/GlassCard'

// Staff (technicians, collectors) refer customers with their own code. When a
// customer they referred is installed and pays the installation, they earn the
// business's referral reward, paid in cash by Accounting.

type Referred = { name: string | null; status: string; amount: number | null }
type Summary = { code: string; enabled: boolean; reward: number; earned: number; paid: number; customers: Referred[] }

const APP_DOWNLOAD_URL = 'https://bizoftph.com/download'
const peso = (n: unknown) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`

export function StaffReferralCard() {
  const business = useBusiness()
  const bizName = business?.name || 'PKC NetLink'
  const [data, setData] = useState<Summary | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    setError('')
    const { data: result, error: rpcError } = await supabase.rpc('my_staff_referral')
    if (rpcError) setError(friendlyError(rpcError, 'Could not load your referral code.'))
    else setData(result as Summary)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function share() {
    if (!data?.code) return
    await Share.share({
      title: `${bizName} referral`,
      message:
        `Get fiber internet from ${bizName}!\n\n` +
        `1. Download the app:\n${APP_DOWNLOAD_URL}?ref=${encodeURIComponent(data.code)}\n\n` +
        `2. When you sign up, enter my referral code:\n${data.code}`,
    }).catch(() => {})
  }

  if (error) {
    return (
      <GlassCard>
        <Text style={styles.error}>{error}</Text>
      </GlassCard>
    )
  }
  if (!data) {
    return (
      <GlassCard>
        <ActivityIndicator color={colors.accent} />
      </GlassCard>
    )
  }
  if (!data.enabled) return null

  const unpaid = Number(data.earned) - Number(data.paid)
  return (
    <GlassCard>
      <Text style={styles.eyebrow}>REFER & EARN</Text>
      <Text style={styles.lead}>
        Refer a customer with your code. You earn {peso(data.reward)} once they are installed and their installation payment is
        verified. Accounting pays it in cash.
      </Text>
      <View style={styles.codeRow}>
        <Text style={styles.code} selectable>
          {data.code}
        </Text>
        <Pressable onPress={() => void share()} style={styles.shareBtn} accessibilityRole="button" accessibilityLabel="Share my referral code">
          <Ionicons name="share-social" size={18} color={colors.bg} />
          <Text style={styles.shareText}>Share</Text>
        </Pressable>
      </View>
      <View style={styles.stats}>
        <Text style={styles.stat}>
          Referred <Text style={styles.statValue}>{data.customers.length}</Text>
        </Text>
        <Text style={styles.stat}>
          Earned <Text style={styles.statValue}>{peso(data.earned)}</Text>
        </Text>
        <Text style={styles.stat}>
          To collect <Text style={[styles.statValue, unpaid > 0 && { color: colors.warning }]}>{peso(unpaid)}</Text>
        </Text>
      </View>
      {data.customers.length > 0 && (
        <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" style={styles.toggle}>
          <Text style={styles.toggleText}>{open ? 'Hide' : 'Show'} the customers you referred</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
        </Pressable>
      )}
      {open &&
        data.customers.map((c, i) => (
          <View key={i} style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>
              {c.name || 'Customer'}
            </Text>
            <Text style={[styles.status, { color: c.status === 'Paid' ? colors.success : c.status === 'Earned' ? colors.warning : colors.muted }]}>
              {c.status}
              {c.amount ? ` · ${peso(c.amount)}` : ''}
            </Text>
          </View>
        ))}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  lead: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: spacing.xs },
  codeRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md, gap: spacing.sm },
  code: { flex: 1, color: colors.text, fontSize: 26, fontWeight: '900', letterSpacing: 3 },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.accent,
    borderRadius: radii.round, paddingHorizontal: spacing.md, paddingVertical: 10,
  },
  shareText: { color: colors.bg, fontWeight: '900' },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.md },
  stat: { color: colors.muted, fontSize: 12 },
  statValue: { color: colors.text, fontWeight: '800' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.md },
  toggleText: { color: colors.accent, fontWeight: '700', fontSize: 13 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, marginTop: 6, gap: spacing.sm },
  name: { color: colors.text, flex: 1 },
  status: { fontSize: 12, fontWeight: '700' },
  error: { color: colors.danger },
})
