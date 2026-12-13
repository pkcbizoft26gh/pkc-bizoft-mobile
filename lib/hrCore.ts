// Pure HR helpers (no React Native imports) so `node --test lib/hr.test.ts` can run them.

export type PayslipRow = { label: string; amount: number; kind: 'earning' | 'deduction' }

export type PayslipNumbers = {
  base: number
  not_employed_days: number
  not_employed_amount: number
  absent_days: number
  absent_amount: number
  late_minutes: number
  late_amount: number
  undertime_minutes: number
  undertime_amount: number
  correction_amount: number
  correction_note: string | null
  tool_deduction: number
  advance_deduction: number
  adjustments: { kind: string; label: string; amount: number }[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Dec 1-15, 2026" for a cutoff (dates as YYYY-MM-DD). */
export function periodLabel(start: string, end: string) {
  const [y, m, d] = start.split('-').map(Number)
  const endDay = Number(end.split('-')[2])
  return `${MONTHS[m - 1]} ${d}-${endDay}, ${y}`
}

/** Payslip lines in display order: salary, added pay, then deductions (negative). Zero rows are left out. */
export function payslipRows(p: PayslipNumbers): PayslipRow[] {
  const rows: PayslipRow[] = []
  const earn = (label: string, amount: number) => { if (Number(amount)) rows.push({ label, amount: Number(amount), kind: 'earning' }) }
  const ded = (label: string, amount: number) => { if (Number(amount)) rows.push({ label, amount: -Number(amount), kind: 'deduction' }) }
  earn('Half-month salary', p.base)
  for (const a of p.adjustments || []) if (a.kind === 'earning') earn(a.label, a.amount)
  ded(`Not yet / no longer employed (${p.not_employed_days} days)`, p.not_employed_amount)
  ded(`Absent ${Number(p.absent_days)} day(s)`, p.absent_amount)
  ded(`Late ${p.late_minutes} min`, p.late_amount)
  ded(`Undertime ${p.undertime_minutes} min`, p.undertime_amount)
  ded(p.correction_note || 'Correction from the previous payroll', p.correction_amount)
  ded('Tool charge', p.tool_deduction)
  ded('Cash advance', p.advance_deduction)
  for (const a of p.adjustments || []) if (a.kind === 'deduction') ded(a.label, a.amount)
  return rows
}

export function peso(n: number | string | null | undefined) {
  return `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
