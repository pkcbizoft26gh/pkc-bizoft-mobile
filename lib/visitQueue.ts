import AsyncStorage from '@react-native-async-storage/async-storage'

import { supabase } from '@/lib/supabase'
import { isNetworkError } from '@/lib/errors'
import { newRef } from '@/lib/collectQueue'

// A collector's visit with no payment ("visited, no payment" / "visited, no answer").
// With no signal it is kept on the phone and sent later; its ref makes a resend safe.
export type VisitOutcome = 'no_payment' | 'no_answer'
export type Visit = {
  ref: string
  ownerId: string
  billingId: string
  outcome: VisitOutcome
  note: string | null
  latitude: number | null
  longitude: number | null
  visitedAt: string
}

export const OUTCOME_LABEL: Record<VisitOutcome, string> = {
  no_payment: 'Visited, no payment',
  no_answer: 'Visited, no answer',
}

const KEY = 'visit-queue:v1'
let flushing = false

async function read(): Promise<Visit[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) || '[]') as Visit[]
  } catch {
    return []
  }
}
const write = (list: Visit[]) => AsyncStorage.setItem(KEY, JSON.stringify(list)).catch(() => {})

async function send(v: Visit) {
  const { error } = await supabase.rpc('collector_log_visit', {
    p_billing_id: v.billingId,
    p_outcome: v.outcome,
    p_note: v.note,
    p_lat: v.latitude,
    p_lng: v.longitude,
    p_visited_at: v.visitedAt,
    p_client_ref: v.ref,
  })
  if (error) throw error
}

// Sends now if possible. Returns 'sent', 'saved' (no signal, kept on the phone),
// or throws when the server refused it.
export async function logVisit(v: Omit<Visit, 'ref'>): Promise<'sent' | 'saved'> {
  const visit = { ...v, ref: newRef() }
  try {
    await send(visit)
    return 'sent'
  } catch (error) {
    if (!isNetworkError(error)) throw error
    await write([...(await read()), visit])
    return 'saved'
  }
}

export async function queuedVisits(ownerId?: string | null) {
  const list = await read()
  return ownerId ? list.filter((v) => v.ownerId === ownerId) : list
}

// Sends what is waiting for the signed-in collector. Refused ones are dropped (they
// would never go through); network failures stay for the next try.
export async function flushVisits(): Promise<number> {
  if (flushing) return 0
  flushing = true
  let sent = 0
  try {
    const { data } = await supabase.auth.getSession()
    const me = data.session?.user.id
    if (!me) return 0
    const keep: Visit[] = []
    for (const v of await read()) {
      if (v.ownerId !== me) {
        keep.push(v)
        continue
      }
      try {
        await send(v)
        sent++
      } catch (error) {
        if (isNetworkError(error)) keep.push(v)
      }
    }
    await write(keep)
  } finally {
    flushing = false
  }
  return sent
}
