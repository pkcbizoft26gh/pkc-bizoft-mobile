// My tools (staff): field tools signed out to me, when they are due back, and a box to explain a damaged or lost one.
import { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii } from '@/constants/theme'
import { GlassCard } from '@/components/GlassCard'
import { explainIncident, listMyTools, type HeldTool } from '@/lib/hr'

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export default function MyToolsScreen() {
  const router = useRouter()
  const [tools, setTools] = useState<HeldTool[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [now, setNow] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setTools(await listMyTools())
      setNow(Date.now())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your tools.')
    } finally {
      setLoading(false)
    }
  }, [])

  useFocusEffect(useCallback(() => { void load() }, [load]))

  async function send(t: HeldTool) {
    const text = (drafts[t.checkoutId] || '').trim()
    if (!text) return setError('Write what happened first.')
    setBusy(t.checkoutId)
    setError('')
    try {
      await explainIncident(t.checkoutId, text)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send.')
    } finally {
      setBusy(null)
    }
  }

  const held = tools.filter((t) => !t.returnedAt)
  const incidents = tools.filter((t) => t.returnedAt)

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
      <Text style={styles.title}>My tools</Text>
      <Text style={styles.muted}>Tools the Stockman signed out to you. Bring them back to the Stockman to return them.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {loading && tools.length === 0 ? <ActivityIndicator color={colors.accent} /> : null}

      <Text style={styles.label}>With me now</Text>
      {!loading && held.length === 0 ? <Text style={styles.muted}>No tools.</Text> : null}
      {held.map((t) => {
        const late = t.dueAt && new Date(t.dueAt).getTime() < now
        return (
          <GlassCard key={t.checkoutId} style={styles.card}>
            <Text style={styles.rowTitle}>{t.name} · {t.tag}</Text>
            <Text style={styles.muted}>Since {when(t.outAt)}</Text>
            <Text style={[styles.muted, late ? { color: colors.danger, fontWeight: '700' } : null]}>
              {t.dueAt ? `Due back ${when(t.dueAt)}${late ? ' (late)' : ''}` : 'You keep this one'}
            </Text>
          </GlassCard>
        )
      })}

      {incidents.length > 0 ? <Text style={styles.label}>Damaged or lost</Text> : null}
      {incidents.map((t) => (
        <GlassCard key={t.checkoutId} style={styles.card}>
          <Text style={styles.rowTitle}>{t.name} · {t.tag}</Text>
          <Text style={[styles.muted, { color: colors.warning }]}>Returned {t.condition} on {when(t.returnedAt as string)}</Text>
          {t.explanation ? (
            <Text style={styles.muted}>Your explanation: {t.explanation}</Text>
          ) : (
            <View style={{ gap: 8 }}>
              <TextInput
                style={styles.input}
                placeholder="What happened?"
                placeholderTextColor={colors.muted}
                multiline
                maxLength={1000}
                value={drafts[t.checkoutId] || ''}
                onChangeText={(v) => setDrafts((d) => ({ ...d, [t.checkoutId]: v }))}
              />
              <Pressable style={styles.primary} onPress={() => void send(t)} disabled={busy === t.checkoutId}>
                <Text style={styles.primaryText}>{busy === t.checkoutId ? 'Sending…' : 'Send explanation'}</Text>
              </Pressable>
            </View>
          )}
          <Text style={styles.muted}>Nothing is taken from your pay unless you agree to it in writing.</Text>
        </GlassCard>
      ))}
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
  card: { padding: 14, borderRadius: radii.md, gap: 4 },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  input: { backgroundColor: colors.input, borderColor: colors.border, borderWidth: 1, borderRadius: radii.sm, color: colors.text, padding: 12, fontSize: 15, minHeight: 70 },
  primary: { backgroundColor: colors.accent, borderRadius: radii.sm, paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: colors.bg, fontWeight: '800' },
})
