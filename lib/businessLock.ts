// What a business's staff see about their Bizoft bill (from the my_business_lock() RPC):
// nothing, an "overdue" warning banner, or the locked pop-up. Same rules and words as the
// website's lib/businessLock.ts. No imports and no Intl, so node --test can load it and
// Hermes formats it the same on every phone.

export type LockRow = {
  locked: boolean | null
  warning: boolean | null
  lock_date: string | null
  amount_due: number | string | null
  business_name?: string | null
  gcash_number?: string | null
  gcash_qr_url?: string | null
  bank_name?: string | null
  bank_account_name?: string | null
  bank_account_number?: string | null
}

export type LockView = { kind: 'none' } | { kind: 'warning'; text: string } | { kind: 'locked' }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function formatBillAmount(value: number | string | null | undefined): string {
  const amount = Number(value)
  const [whole, cents] = (Number.isFinite(amount) ? amount : 0).toFixed(2).split('.')
  return `₱${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`
}

/** "2027-01-16" -> "Jan 15" (the last day before the lock). */
function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

export function lockView(row: LockRow | null): LockView {
  if (!row) return { kind: 'none' }
  if (row.locked) return { kind: 'locked' }
  if (row.warning && row.lock_date) {
    return {
      kind: 'warning',
      text: `Your Bizoft bill of ${formatBillAmount(row.amount_due)} is overdue. Pay by ${dayBefore(row.lock_date)} to avoid being locked out.`,
    }
  }
  return { kind: 'none' }
}

/** True when the server refused a request because the business is locked for an unpaid Bizoft bill. */
export function isLockError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message ?? error ?? ''
  return String(message).includes('business_locked')
}

// The lock gate listens; friendlyError() signals whenever it sees a business_locked refusal,
// so the pop-up opens at once instead of waiting for the next 5-minute check.
const lockListeners = new Set<() => void>()

export function onLockSignal(fn: () => void): () => void {
  lockListeners.add(fn)
  return () => lockListeners.delete(fn)
}

export function signalLock() {
  lockListeners.forEach((fn) => fn())
}
