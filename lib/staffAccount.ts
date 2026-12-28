import { supabase } from './supabase'

// Accounts that work on the website (bizoftph.com), not in the app.
const WEB_PROFILE_ROLES = ['admin', 'accounting', 'inventory']
const WEB_STAFF_ROLES = ['admin', 'accounting', 'inventory', 'stockman']

export const STAFF_SITE_URL = 'https://bizoftph.com/login'

/**
 * True when the account belongs on the website: admin, accounting, inventory or stockman,
 * with no active internet line of its own. A stockman's profile says "customer", so the
 * business membership is checked too. On a network error it answers false and the
 * customer screens open as before.
 */
export async function isWebStaffOnly(userId: string, profileRole?: string | null): Promise<boolean> {
  if (profileRole && WEB_PROFILE_ROLES.includes(profileRole)) return true
  if (profileRole !== 'customer') return false
  try {
    const { data: roles, error } = await supabase.from('tenant_users').select('role').eq('user_id', userId)
    if (error) return false
    if (!(roles || []).some((row: { role: string | null }) => WEB_STAFF_ROLES.includes(String(row.role)))) return false
    const { data: lines, error: linesError } = await supabase.from('clients').select('account_status').eq('user_id', userId)
    if (linesError) return false
    return !(lines || []).some((line: { account_status: string | null }) => String(line.account_status || '').toLowerCase() === 'active')
  } catch {
    return false
  }
}
