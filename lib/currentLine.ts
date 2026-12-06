// The customer's current line (multi-line accounts, like PLDT: one login, several
// connections). Every customer screen loads "my client" through this so it follows the
// line picked in <LinePicker />. Single-line customers never see a picker.
import { useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from './supabase'
import { chooseLine, type Line } from './currentLineCore'

export type { Line }

const KEY = 'pkc.currentLineId'

let lines: Line[] = []
let current: Line | null = null
let loaded: Promise<void> | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

async function load(): Promise<void> {
  const [{ data, error }, stored] = await Promise.all([supabase.rpc('my_lines'), AsyncStorage.getItem(KEY)])
  lines = error ? [] : ((data ?? []) as Line[]).map((l) => ({ ...l, open_balance: Number(l.open_balance ?? 0) }))
  current = chooseLine(lines, stored)
  emit()
}

/** Loads the lines once per sign-in; pass force to refresh balances. */
export function loadLines(force = false): Promise<void> {
  if (!loaded || force) {
    loaded = load().catch(() => {
      loaded = null
    })
  }
  return loaded
}

/** Id of the line the app works on, or null (staff, or no customer record). */
export async function currentLineId(): Promise<string | null> {
  await loadLines()
  return current?.id ?? null
}

export async function setCurrentLine(id: string): Promise<void> {
  const next = lines.find((l) => l.id === id)
  if (!next) return
  current = next
  await AsyncStorage.setItem(KEY, id)
  emit()
}

export function useCurrentLine() {
  const [, force] = useState(0)
  useEffect(() => {
    const l = () => force((n) => n + 1)
    listeners.add(l)
    void loadLines()
    return () => {
      listeners.delete(l)
    }
  }, [])
  return { line: current, lines, setLine: setCurrentLine, refresh: () => loadLines(true) }
}

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') {
    lines = []
    current = null
    loaded = null
    emit()
  }
})

/** Filter for "my client" queries: the current line, or (lines could not load) the
 * login's main record, picked the same way the server does (holder first, then oldest). */
export async function lineMatch(userId: string | null | undefined): Promise<Record<string, string>> {
  const id = await currentLineId()
  if (id) return { id }
  if (!userId) return { user_id: '' }
  const { data } = await supabase
    .from('clients')
    .select('id, account_holder_id, install_date')
    .eq('user_id', userId)
    .order('install_date', { ascending: true, nullsFirst: false })
  const rows = (data ?? []) as { id: string; account_holder_id: string | null }[]
  const main = rows.find((r) => !r.account_holder_id) ?? rows[0]
  return main ? { id: main.id } : { user_id: userId }
}

/** Id of the current line, for effect dependencies: screens reload when it changes. */
export function useLineId(): string | null {
  return useCurrentLine().line?.id ?? null
}

/** Same for referrals, which are per person: the main line. */
export async function mainLineMatch(userId: string | null | undefined): Promise<Record<string, string>> {
  await loadLines()
  const main = lines.find((l) => l.is_holder)?.id
  return main ? { id: main } : { user_id: userId ?? '' }
}

/** Runs `onChange` when the customer picks another line (not on the first load). */
export function useLineChange(onChange: () => void) {
  const { line } = useCurrentLine()
  const id = line?.id ?? null
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!id || id === seen.current) return
    const first = seen.current === null
    seen.current = id
    if (!first) onChange()
    // onChange is read at change time on purpose; screens pass a fresh closure each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
}
