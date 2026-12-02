import { useCallback, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, spacing } from '../constants/theme'
import { supabase } from '@/lib/supabase'
import { API_BASE_URL } from '@/lib/api'
import { friendlyError } from '@/lib/errors'
import { Alert } from '@/components/AppAlert'
import { GlassCard } from '@/components/GlassCard'

// Area surveys assigned to this technician: people who asked the Facebook Page for
// a new connection. Call them, find the place, then say if we can install there.
// The web app tells the customer on Messenger (or by SMS) right away.

type Survey = {
  id: string
  full_name: string | null
  address: string | null
  mobile: string | null
  status: 'survey' | 'can_install' | 'not_covered'
  survey_date: string | null
  outside_coverage: boolean
}

async function call(path: string, init?: RequestInit) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Please sign in again.')
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body?.error || 'The request failed.')
  return body
}

const day = (d: string | null) =>
  d ? new Date(`${d}T00:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }) : 'No date'

export function SurveysCard() {
  const [surveys, setSurveys] = useState<Survey[]>([])
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState<{ id: string; result: 'can_install' | 'not_covered' } | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const body = await call('/api/messenger/surveys')
      setSurveys(((body.leads || []) as Survey[]).filter((s) => s.status === 'survey'))
    } catch {
      // Surveys are extra: never break the dashboard over them.
    } finally {
      setLoaded(true)
    }
  }, [])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  async function save() {
    if (!open || busy) return
    setBusy(true)
    try {
      const body = await call('/api/messenger/surveys', {
        method: 'POST',
        body: JSON.stringify({ action: 'result', id: open.id, result: open.result, note }),
      })
      const told = body.notified === 'messenger' ? 'on Messenger' : body.notified === 'sms' ? 'by text' : null
      Alert.alert('Saved', told ? `The customer was told ${told}.` : 'Saved. The customer could not be reached; the office will call them.')
      setOpen(null)
      setNote('')
      await load()
    } catch (err) {
      Alert.alert('Could not save', friendlyError(err, 'Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (!loaded || surveys.length === 0) return null

  return (
    <View style={{ gap: spacing.md }}>
      <Text style={styles.section}>Area surveys ({surveys.length})</Text>
      {surveys.map((s) => (
        <GlassCard key={s.id} style={{ gap: spacing.sm }}>
          <View style={styles.row}>
            <Ionicons name="map-outline" size={20} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>
                {s.full_name || 'New customer'}
              </Text>
              <Text style={styles.meta}>{day(s.survey_date)}</Text>
            </View>
          </View>
          <Text style={styles.address}>{s.address || 'No address given'}</Text>
          {s.outside_coverage ? <Text style={styles.warn}>May be outside our coverage — check the line.</Text> : null}

          <View style={styles.row}>
            {s.mobile ? (
              <Pressable style={styles.ghost} onPress={() => void Linking.openURL(`tel:0${s.mobile!.slice(-10)}`)}>
                <Ionicons name="call-outline" size={16} color={colors.accent} />
                <Text style={styles.ghostText}>Call</Text>
              </Pressable>
            ) : null}
            {s.address ? (
              <Pressable
                style={styles.ghost}
                onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address!)}`)}
              >
                <Ionicons name="navigate-outline" size={16} color={colors.accent} />
                <Text style={styles.ghostText}>Map</Text>
              </Pressable>
            ) : null}
          </View>

          {open?.id === s.id ? (
            <View style={{ gap: spacing.sm }}>
              <TextInput
                style={styles.input}
                value={note}
                onChangeText={setNote}
                maxLength={300}
                multiline
                placeholder={open.result === 'can_install' ? 'Note for the office (optional), e.g. needs 3 poles' : 'Reason (optional), e.g. too far from the box'}
                placeholderTextColor={colors.muted}
              />
              <View style={styles.row}>
                <Pressable style={styles.ghost} disabled={busy} onPress={() => setOpen(null)}>
                  <Text style={styles.ghostText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { backgroundColor: open.result === 'can_install' ? colors.success : colors.danger }]}
                  disabled={busy}
                  onPress={() => void save()}
                >
                  {busy ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.btnText}>Save</Text>}
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.row}>
              <Pressable
                style={[styles.btn, { backgroundColor: colors.success }]}
                onPress={() => {
                  setOpen({ id: s.id, result: 'can_install' })
                  setNote('')
                }}
              >
                <Text style={styles.btnText}>Can install</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: colors.danger }]}
                onPress={() => {
                  setOpen({ id: s.id, result: 'not_covered' })
                  setNote('')
                }}
              >
                <Text style={styles.btnText}>Not covered</Text>
              </Pressable>
            </View>
          )}
        </GlassCard>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  section: { color: colors.text, fontSize: 18, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  name: { color: colors.text, fontSize: 16, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  address: { color: colors.text, fontSize: 14 },
  warn: { color: colors.warning, fontSize: 12, fontWeight: '700' },
  ghost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.round,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  ghostText: { color: colors.accent, fontWeight: '800' },
  btn: { borderRadius: radii.round, paddingHorizontal: spacing.lg, paddingVertical: 10, minWidth: 110, alignItems: 'center' },
  btnText: { color: colors.bg, fontWeight: '900' },
  input: {
    backgroundColor: colors.input,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    padding: spacing.md,
    minHeight: 70,
    textAlignVertical: 'top',
  },
})
