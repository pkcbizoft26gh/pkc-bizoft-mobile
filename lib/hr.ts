// HR data for staff on the app: own payslips, cash advances, tools held.
// Everything goes through RLS (own rows only) or the hr_* database functions.
import { supabase } from '@/lib/supabase'
import type { PayslipNumbers } from '@/lib/hrCore'

export { periodLabel, payslipRows, peso } from '@/lib/hrCore'

export type PayslipSummary = { lineId: string; periodStart: string; periodEnd: string; payDate: string; net: number; status: string }
export type Payslip = PayslipNumbers & {
  id: string
  business: string
  employee: string
  employee_number: string | null
  period_start: string
  period_end: string
  pay_date: string
  daily_rate: number
  absent_dates: string[]
  net: number
  advances: { reason: string; amount: number; balance: number }[]
}
export type Advance = { id: string; amount: number; reason: string; installments: number; status: string; requested_at: string; reject_reason: string | null; balance: number | null }
export type HeldTool = {
  checkoutId: string
  name: string
  tag: string
  outAt: string
  dueAt: string | null
  returnedAt: string | null
  condition: string | null
  explanation: string | null
}

function fail(message: string | undefined): never {
  throw new Error(message || 'Something went wrong. Try again.')
}

async function me() {
  const { data } = await supabase.auth.getUser()
  const id = data.user?.id
  if (!id) fail('Please sign in again.')
  return id
}

export async function listMyPayslips(): Promise<PayslipSummary[]> {
  const uid = await me()
  const { data, error } = await supabase
    .from('payroll_lines')
    .select('id, net, run:payroll_runs(period_start, period_end, pay_date, status)')
    .eq('user_id', uid)
  if (error) fail(error.message)
  type Row = { id: string; net: string; run: { period_start: string; period_end: string; pay_date: string; status: string } | null }
  return ((data || []) as unknown as Row[])
    .filter((r) => r.run)
    .map((r) => ({ lineId: r.id, periodStart: r.run!.period_start, periodEnd: r.run!.period_end, payDate: r.run!.pay_date, net: Number(r.net), status: r.run!.status }))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart))
}

export async function getPayslip(lineId: string): Promise<Payslip> {
  const { data, error } = await supabase.rpc('hr_payslip', { p_line: lineId })
  if (error) fail(error.message)
  return data as Payslip
}

/** Own pay profile: status decides whether cash advances are allowed. */
export async function myEmployment(tenantId: string): Promise<{ status: string | null; monthlyRate: number | null }> {
  const uid = await me()
  const { data } = await supabase.from('staff_pay').select('employment_status, monthly_rate').eq('tenant_id', tenantId).eq('user_id', uid).maybeSingle()
  return { status: data?.employment_status ?? null, monthlyRate: data?.monthly_rate == null ? null : Number(data.monthly_rate) }
}

export async function listMyAdvances(): Promise<Advance[]> {
  const uid = await me()
  const { data, error } = await supabase
    .from('cash_advances')
    .select('id, amount, reason, installments, status, requested_at, reject_reason')
    .eq('user_id', uid)
    .order('requested_at', { ascending: false })
  if (error) fail(error.message)
  return Promise.all(
    (data || []).map(async (a) => {
      let balance: number | null = null
      if (a.status === 'released') {
        const { data: b } = await supabase.rpc('hr_advance_balance', { p_advance: a.id })
        balance = b == null ? null : Number(b)
      }
      return { ...a, amount: Number(a.amount), balance } as Advance
    }),
  )
}

export async function advanceRoom(tenantId: string, userId: string): Promise<number> {
  const { data, error } = await supabase.rpc('hr_advance_room', { p_tenant: tenantId, p_user: userId })
  if (error) fail(error.message)
  return Number(data || 0)
}

export async function requestAdvance(tenantId: string, amount: number, reason: string, installments?: number) {
  const { error } = await supabase.rpc('hr_request_advance', {
    p_tenant: tenantId,
    p_amount: amount,
    p_reason: reason,
    p_installments: installments ?? null,
  })
  if (error) fail(error.message)
}

export async function listMyTools(): Promise<HeldTool[]> {
  const uid = await me()
  const { data, error } = await supabase
    .from('tool_checkouts')
    .select('id, out_at, due_at, returned_at, return_condition, explanation, tool:tools(name, tag_code)')
    .eq('user_id', uid)
    .order('out_at', { ascending: false })
    .limit(50)
  if (error) fail(error.message)
  type Row = { id: string; out_at: string; due_at: string | null; returned_at: string | null; return_condition: string | null; explanation: string | null; tool: { name: string; tag_code: string } | null }
  return ((data || []) as unknown as Row[])
    .filter((r) => !r.returned_at || r.return_condition === 'damaged' || r.return_condition === 'lost')
    .map((r) => ({
      checkoutId: r.id,
      name: r.tool?.name ?? 'Tool',
      tag: r.tool?.tag_code ?? '',
      outAt: r.out_at,
      dueAt: r.due_at,
      returnedAt: r.returned_at,
      condition: r.return_condition,
      explanation: r.explanation,
    }))
}

export async function explainIncident(checkoutId: string, text: string) {
  const { error } = await supabase.rpc('hr_tool_explain', { p_checkout: checkoutId, p_text: text })
  if (error) fail(error.message)
}
