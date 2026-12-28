import { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, shadows } from '@/constants/theme'
import { enableWebPush, getWebPushState, type WebPushState } from '@/lib/webPush'

// Web only: a one-time, dismissible prompt to turn on browser notifications for
// the /app PWA. Renders nothing on the phone app (that uses native push), when
// already on, or when the browser can't do web push.
const DISMISS_KEY = 'pkc.webpush.dismissed'

export function WebPushBanner() {
  const [state, setState] = useState<WebPushState | 'loading'>('loading')
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (Platform.OS !== 'web') return
    try {
      setDismissed(window.localStorage.getItem(DISMISS_KEY) === '1')
    } catch {
      // ignore
    }
    void getWebPushState().then(setState)
  }, [])

  const dismiss = useCallback(() => {
    setDismissed(true)
    try {
      window.localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // ignore
    }
  }, [])

  const enable = useCallback(async () => {
    setBusy(true)
    setMsg('')
    const res = await enableWebPush()
    setBusy(false)
    if (res.ok) {
      setState('on')
    } else {
      setMsg(res.error || 'Could not turn on notifications.')
    }
  }, [])

  if (Platform.OS !== 'web') return null
  if (state === 'loading' || state === 'on' || state === 'unsupported') return null
  if (dismissed) return null

  const iosInstall = state === 'needs-install'
  const blocked = state === 'blocked'

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <View style={styles.card}>
        <Ionicons name="notifications" size={20} color={colors.accent} style={{ marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Turn on notifications</Text>
          <Text style={styles.body}>
            {iosInstall
              ? 'On iPhone/iPad: tap Share, then “Add to Home Screen”. Open PKC NetLink from the new icon, then turn on notifications.'
              : blocked
                ? 'Notifications are blocked for this site. Allow them in your browser settings, then reload.'
                : 'Get alerts about bills, payments and job updates — even when this page is closed.'}
          </Text>
          {msg ? <Text style={styles.err}>{msg}</Text> : null}
          {!iosInstall && !blocked ? (
            <View style={styles.actions}>
              <Pressable style={styles.enable} onPress={() => void enable()} disabled={busy}>
                <Text style={styles.enableText}>{busy ? 'Turning on…' : 'Turn on'}</Text>
              </Pressable>
              <Pressable style={styles.later} onPress={dismiss} disabled={busy}>
                <Text style={styles.laterText}>Not now</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
        <Pressable onPress={dismiss} hitSlop={10} style={styles.close}>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 92,
    alignItems: 'center',
    zIndex: 50,
  },
  card: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    maxWidth: 560,
    width: '100%',
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: 14,
    ...shadows.card,
  },
  title: { ...typographyTitle(), color: colors.text, marginBottom: 2 },
  body: { fontSize: 13, lineHeight: 19, color: colors.muted },
  err: { fontSize: 12, lineHeight: 17, color: colors.danger, marginTop: 6 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  enable: {
    backgroundColor: colors.accent,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: radii.round,
  },
  enableText: { color: colors.bg, fontWeight: '800', fontSize: 13 },
  later: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: radii.round },
  laterText: { color: colors.muted, fontWeight: '700', fontSize: 13 },
  close: { padding: 2 },
})

function typographyTitle() {
  return { fontSize: 15, fontWeight: '800' as const }
}
