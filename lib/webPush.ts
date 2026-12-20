// Web (browser) push for the /app PWA. No-ops on native (the phone app uses
// expo-notifications / FCM via lib/push.ts). Subscriptions are saved to the
// same web_push_subscriptions table the staff portal uses (surface 'app'), and
// the send-push edge function delivers to them alongside phone push.
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import { supabase } from '@/lib/supabase'

const SW_URL = '/app/push-sw.js'
const SW_SCOPE = '/app/'

export type WebPushState = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on'

function isWeb() {
  return Platform.OS === 'web' && typeof window !== 'undefined'
}

function isIOS() {
  return typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)
}

function isStandalone() {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function getWebPushState(): Promise<WebPushState> {
  if (!isWeb()) return 'unsupported'
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (!supported) return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  try {
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE)
    const sub = reg ? await reg.pushManager.getSubscription() : null
    return sub ? 'on' : 'off'
  } catch {
    return 'off'
  }
}

export async function enableWebPush(): Promise<{ ok: boolean; error?: string }> {
  if (!isWeb()) return { ok: false, error: 'Not supported here.' }
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      return { ok: false, error: permission === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Permission not granted.' }
    }
    const reg = await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE })
    await navigator.serviceWorker.ready

    const keyRes = await fetch('/api/push/public-key')
    const { key } = await keyRes.json()
    if (!key) return { ok: false, error: 'Notifications are not configured yet.' }

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    })
    const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }

    const { data: sess } = await supabase.auth.getSession()
    const uid = sess.session?.user.id
    if (!uid) return { ok: false, error: 'Please sign in again.' }

    const { error } = await supabase.from('web_push_subscriptions').upsert(
      {
        user_id: uid,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        surface: 'app',
        label: `${navigator.platform || 'Browser'} · v${Constants.expoConfig?.version ?? ''}`,
      },
      { onConflict: 'endpoint' },
    )
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not turn on notifications.' }
  }
}

export async function disableWebPush(): Promise<void> {
  if (!isWeb()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE)
    const sub = reg ? await reg.pushManager.getSubscription() : null
    if (sub) {
      await supabase.from('web_push_subscriptions').delete().eq('endpoint', sub.endpoint)
      await sub.unsubscribe()
    }
  } catch {
    // Non-fatal.
  }
}
