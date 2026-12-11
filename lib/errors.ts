// Turns raw errors (e.g. "java.net.UnknownHostException ...", "violates row-level
// security policy", "JWT expired") into text a customer can act on. Messages we wrote
// ourselves in the database ("You already rated this job.") pass through unchanged.
import { isLockError, signalLock } from '@/lib/businessLock'

const NETWORK_PATTERN =
  /network request failed|fetch failed|failed to fetch|unknownhost|unable to resolve host|timed? ?out|failed to connect|no address associated|econn|enotfound|aborterror/i

// Anything that reads like database, server or code internals.
const TECHNICAL_PATTERN =
  /violates|duplicate key|permission denied|row-level security|\brls\b|jwt|schema cache|pgrst|\bpg\b|sqlstate|relation ".*" does not exist|column ".*" does not exist|could not find the function|function .* does not exist|invalid input syntax|null value in column|syntax error|unexpected token|\bjson\b|undefined is not|cannot read propert|is not a function|is not an object|typeerror|referenceerror|internal server|service unavailable|bad gateway/i

export function isNetworkError(error: any): boolean {
  return NETWORK_PATTERN.test(String(error?.message ?? error ?? ''))
}

// Bizoft plan limits (same words as the web's lib/features.ts).
const PLAN_TEXTS: [string, string][] = [
  ['customer_limit_reached_signup', 'This business is not taking online sign-ups right now. Please contact them directly.'],
  ['customer_limit_reached', "Your plan's customer limit is reached. Ask Bizoft to upgrade."],
  ['feature_not_in_plan', "This feature isn't in your business's plan. Ask Bizoft to upgrade."],
]

export function planErrorText(error: any): string | null {
  const message = String(error?.message ?? error ?? '')
  for (const [key, text] of PLAN_TEXTS) if (message.includes(key)) return text
  return null
}

/** True for a refusal because the business's plan lacks the feature (background calls stay quiet). */
export function isPlanRefusal(error: any): boolean {
  return String(error?.message ?? error ?? '').includes('feature_not_in_plan')
}

export function friendlyError(error: any, fallback: string): string {
  if (isLockError(error)) {
    signalLock()
    return "Your business's Bizoft bill is unpaid, so access is paused. Ask your admin to pay Bizoft."
  }
  const plan = planErrorText(error)
  if (plan) return plan
  if (isNetworkError(error)) {
    return 'No internet connection. Check your Wi-Fi or mobile data, then try again.'
  }
  const message = String(error?.message ?? '').trim()
  if (!message) return fallback
  if (/jwt expired|invalid jwt|refresh token/i.test(message)) {
    return 'Your session ended. Please sign in again.'
  }
  if (TECHNICAL_PATTERN.test(message) || message.length > 220) {
    return fallback
  }
  return message
}
