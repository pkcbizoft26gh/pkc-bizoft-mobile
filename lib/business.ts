import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AppState } from 'react-native'

// One app for every business on BIZOFT. The app itself is PKC NetLink (powered by BIZOFT); after
// sign-in, customer-facing text uses the person's own business (my_business()):
// its name and its referral rules. Cached for the session and refreshed on sign-in.

export const APP_NAME = 'PKC NetLink'

export type Business = {
  id: string
  name: string
  slug: string | null
  referral_enabled: boolean
  referral_reward: number
  referral_fee: number
  /** Bizoft plan name (null = no plan: everything on). */
  plan_name?: string | null
  /** Enabled plan features (all of them when the business has no plan). */
  features?: string[] | null
}

let cached: Business | null = null
let cachedFor: string | null = null
let loading: Promise<Business | null> | null = null
const listeners = new Set<(b: Business | null) => void>()

function publish(b: Business | null, uid: string | null) {
  cached = b
  cachedFor = uid
  listeners.forEach((fn) => fn(b))
}

/** The signed-in person's business, or null before sign-in / while loading. */
export function currentBusiness() {
  return cached
}

/** True when the business's Bizoft plan includes the feature. Unknown yet / no plan = true. */
export function hasFeature(key: string, b: Business | null = cached) {
  return !b?.features || b.features.includes(key)
}

/** Business name for messages, receipts and headers; "BIZOFT" until it is known. */
export function businessName(fallback = APP_NAME) {
  return cached?.name ?? fallback
}

let lastFetch = 0

export async function loadBusiness(force = false): Promise<Business | null> {
  const { data } = await supabase.auth.getSession()
  const uid = data.session?.user?.id ?? null
  if (!uid) {
    if (cached) publish(null, null)
    return null
  }
  if (!force && cached && cachedFor === uid) return cached
  if (loading) return loading
  loading = (async () => {
    try {
      const { data: rows, error } = await supabase.rpc('my_business')
      if (error) return cached
      const row = (Array.isArray(rows) ? rows[0] : rows) as Business | undefined
      const b = row
        ? { ...row, referral_reward: Number(row.referral_reward), referral_fee: Number(row.referral_fee) }
        : null
      lastFetch = Date.now()
      if (JSON.stringify(b) !== JSON.stringify(cached) || cachedFor !== uid) publish(b, uid)
      return b
    } finally {
      loading = null
    }
  })()
  return loading
}

// Keep the cache in step with sign-in / sign-out. Deferred: supabase-js must not
// be awaited inside its own auth callback.
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') {
    publish(null, null)
    return
  }
  if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') {
    setTimeout(() => {
      void loadBusiness(event === 'SIGNED_IN')
    }, 0)
  }
})

// Coming back to the app re-checks the business (at most once a minute), so a plan change by
// Bizoft shows without signing out.
AppState.addEventListener('change', (state) => {
  if (state === 'active' && cached && Date.now() - lastFetch > 60_000) void loadBusiness(true)
})

/** Re-renders when the business is known or changes. */
export function useBusiness() {
  const [b, setB] = useState<Business | null>(cached)
  useEffect(() => {
    listeners.add(setB)
    void loadBusiness()
    return () => {
      listeners.delete(setB)
    }
  }, [])
  return b
}
