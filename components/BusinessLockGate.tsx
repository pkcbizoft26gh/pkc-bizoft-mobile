import { useCallback, useEffect, useState } from 'react'
import { AppState, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, radii } from '@/constants/theme'
import { supabase } from '@/lib/supabase'
import { formatBillAmount, lockView, onLockSignal, type LockRow } from '@/lib/businessLock'

// Bizoft bills each business. When the bill is overdue the business's staff see a banner at the
// top; after the grace period the server refuses them and this pop-up covers the app until Bizoft
// records the payment. Customers always get "not locked" from my_business_lock(), so they never
// see it. Same words as the website's BusinessLockGate.

const EVERY_MS = 5 * 60 * 1000

export function BusinessLockGate() {
  const insets = useSafeAreaInsets()
  const [row, setRow] = useState<LockRow | null>(null)
  const [checking, setChecking] = useState(false)

  const check = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    if (!session.session) {
      setRow(null)
      return
    }
    setChecking(true)
    try {
      const { data, error } = await supabase.rpc('my_business_lock')
      if (!error) setRow(((Array.isArray(data) ? data[0] : data) as LockRow) ?? null)
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(() => void check(), 0)
    const timer = setInterval(() => void check(), EVERY_MS)
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check()
    })
    const auth = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') setRow(null)
      if (event === 'SIGNED_IN') setTimeout(() => void check(), 0)
    })
    // Any request the server refused with business_locked re-checks at once.
    const off = onLockSignal(() => void check())
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      app.remove()
      auth.data.subscription.unsubscribe()
      off()
    }
  }, [check])

  const view = lockView(row)
  if (view.kind === 'none' || !row) return null

  if (view.kind === 'warning') {
    return (
      <View pointerEvents="none" style={[styles.banner, { top: insets.top }]}>
        <Text style={styles.bannerText}>{view.text}</Text>
      </View>
    )
  }

  const bank = [row.bank_name, row.bank_account_name, row.bank_account_number].filter(Boolean).join(' · ')
  return (
    <View style={styles.cover} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={[styles.box, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 32 }]}>
        <Text style={styles.title} accessibilityRole="header">
          Pay your Bizoft bill
        </Text>
        <Text style={styles.body}>
          {row.business_name ? `${row.business_name}'s` : "Your business's"} access is paused because the Bizoft bill is
          past its grace period.
        </Text>
        <Text style={styles.amount}>{formatBillAmount(row.amount_due)}</Text>
        {row.gcash_qr_url ? (
          <Image source={{ uri: row.gcash_qr_url }} style={styles.qr} resizeMode="contain" accessibilityLabel="GCash QR code for paying Bizoft" />
        ) : null}
        {row.gcash_number ? <Text style={styles.detail}>GCash: {row.gcash_number}</Text> : null}
        {bank ? <Text style={styles.detail}>Bank: {bank}</Text> : null}
        <Text style={styles.body}>Once Bizoft records your payment, your access comes back right away.</Text>
        <View style={styles.actions}>
          <Pressable style={styles.ghost} onPress={() => void supabase.auth.signOut({ scope: 'local' })} accessibilityRole="button">
            <Text style={styles.ghostText}>Sign out</Text>
          </Pressable>
          <Pressable style={styles.primary} disabled={checking} onPress={() => void check()} accessibilityRole="button">
            <Text style={styles.primaryText}>{checking ? 'Checking…' : 'Check again'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 900,
    elevation: 900,
    backgroundColor: 'rgba(255, 200, 87, 0.95)',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  bannerText: { color: '#1B1300', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  cover: {
    ...StyleSheet.absoluteFill,
    zIndex: 1001,
    elevation: 1001,
    backgroundColor: colors.bg,
  },
  box: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 28, gap: 12 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  body: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  amount: { color: colors.accent, fontSize: 32, fontWeight: '800', marginVertical: 4 },
  qr: { width: 200, height: 200, alignSelf: 'center', borderRadius: radii.md, backgroundColor: colors.white },
  detail: { color: colors.text, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 12, marginTop: 12 },
  ghost: {
    flex: 1,
    height: 50,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  primary: { flex: 1, height: 50, borderRadius: radii.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: colors.bg, fontSize: 15, fontWeight: '800' },
})
