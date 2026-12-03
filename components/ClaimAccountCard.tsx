import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors, radii } from '@/constants/theme'
import { GlassCard } from './GlassCard'
import { supabase } from '@/lib/supabase'
import { API_BASE_URL } from '@/lib/api'

// Shown to a new sign-up that has no connection yet. An existing client (added by our
// staff before they had the app) links this login to their real account by proving the
// mobile number on it with a texted code.
async function claim(body: Record<string, string>) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return { ok: false, error: 'Please sign in again.' }
  try {
    const response = await fetch(`${API_BASE_URL}/api/account/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const json = await response.json().catch(() => ({}))
    return { ok: response.ok && json.ok !== false, ...json } as { ok: boolean; error?: string; last4?: string }
  } catch {
    return { ok: false, error: 'No internet connection. Please try again.' }
  }
}

export function ClaimAccountCard({ bizName, onLinked }: { bizName: string; onLinked: () => void }) {
  const [open, setOpen] = useState(false)
  const [mobile, setMobile] = useState('')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const send = async () => {
    setBusy(true); setError(null)
    const res = await claim({ step: 'start', mobile })
    setBusy(false)
    if (!res.ok) return setError(res.error || 'Something went wrong. Please try again.')
    setSentTo(res.last4 || mobile.slice(-4)); setCode('')
  }
  const verify = async () => {
    setBusy(true); setError(null)
    const res = await claim({ step: 'verify', code })
    setBusy(false)
    if (!res.ok) return setError(res.error || 'Something went wrong. Please try again.')
    setDone(true)
    onLinked()
  }

  if (done) {
    return (
      <GlassCard style={styles.card}>
        <Text style={styles.title}>✅ Your account is linked</Text>
        <Text style={styles.body}>Your bills and payments will show here now.</Text>
      </GlassCard>
    )
  }

  return (
    <GlassCard style={styles.card} onPress={open ? undefined : () => setOpen(true)}>
      <View style={styles.row}>
        <Ionicons name="link-outline" size={22} color={colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Already a {bizName} client?</Text>
          <Text style={styles.body}>Link your existing account to see your bills and pay in the app.</Text>
        </View>
        {!open ? <Ionicons name="chevron-forward" size={20} color={colors.muted} /> : null}
      </View>

      {open && !sentTo ? (
        <View style={styles.form}>
          <Text style={styles.label}>Mobile number on your {bizName} account</Text>
          <TextInput
            value={mobile}
            onChangeText={(t) => setMobile(t.replace(/[^0-9+]/g, '').slice(0, 13))}
            placeholder="09123456789"
            placeholderTextColor={colors.muted}
            keyboardType="phone-pad"
            style={styles.input}
          />
          <Pressable style={[styles.button, (busy || mobile.length < 11) && styles.disabled]} disabled={busy || mobile.length < 11} onPress={send}>
            {busy ? <ActivityIndicator color="#001018" /> : <Text style={styles.buttonText}>Text me a code</Text>}
          </Pressable>
        </View>
      ) : null}

      {open && sentTo ? (
        <View style={styles.form}>
          <Text style={styles.label}>Enter the 6-digit code we texted to the number ending in {sentTo}</Text>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={styles.input}
          />
          <Pressable style={[styles.button, (busy || code.length !== 6) && styles.disabled]} disabled={busy || code.length !== 6} onPress={verify}>
            {busy ? <ActivityIndicator color="#001018" /> : <Text style={styles.buttonText}>Link my account</Text>}
          </Pressable>
          <Pressable onPress={() => { setSentTo(null); setError(null) }} hitSlop={8}>
            <Text style={styles.link}>Use a different number</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: { marginBottom: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { color: colors.text, fontSize: 16, fontWeight: '700' },
  body: { color: colors.muted, fontSize: 13, marginTop: 2 },
  form: { marginTop: 14, gap: 10 },
  label: { color: colors.text, fontSize: 13 },
  input: {
    borderWidth: 1, borderColor: 'rgba(0,229,255,0.25)', borderRadius: radii.md, paddingHorizontal: 14,
    paddingVertical: 12, color: colors.text, fontSize: 16, backgroundColor: 'rgba(255,255,255,0.04)',
  },
  button: { backgroundColor: colors.accent, borderRadius: radii.md, paddingVertical: 13, alignItems: 'center' },
  buttonText: { color: '#001018', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.5 },
  link: { color: colors.accent, fontSize: 13, textAlign: 'center' },
  error: { color: colors.danger, fontSize: 13, marginTop: 10 },
})
