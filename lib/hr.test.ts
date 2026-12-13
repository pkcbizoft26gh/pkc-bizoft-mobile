// @ts-nocheck - Node test file (run with: node --test lib/hr.test.ts), not part of the app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { periodLabel, payslipRows } from './hrCore.ts'

test('periodLabel shows the cutoff', () => {
  assert.equal(periodLabel('2026-12-16', '2026-12-31'), 'Dec 16-31, 2026')
  assert.equal(periodLabel('2026-12-01', '2026-12-15'), 'Dec 1-15, 2026')
})

const slip = {
  base: 7500, not_employed_days: 0, not_employed_amount: 0,
  absent_days: 1, absent_amount: 287.54, late_minutes: 30, late_amount: 17.97,
  undertime_minutes: 0, undertime_amount: 0, correction_amount: 50, correction_note: 'Absent Dec 14 (assumed present)',
  tool_deduction: 100, advance_deduction: 500,
  adjustments: [
    { kind: 'earning', label: 'Field day', amount: 200 },
    { kind: 'deduction', label: 'Uniform', amount: 150 },
  ],
}

test('payslipRows: base first, earnings, then deductions in order, zero rows skipped', () => {
  const rows = payslipRows(slip)
  assert.deepEqual(rows.map((r) => r.label), [
    'Half-month salary', 'Field day',
    'Absent 1 day(s)', 'Late 30 min', 'Absent Dec 14 (assumed present)', 'Tool charge', 'Cash advance', 'Uniform',
  ])
  assert.equal(rows[0].kind, 'earning')
  assert.equal(rows[2].kind, 'deduction')
  assert.equal(rows[2].amount, -287.54)
  assert.ok(!rows.some((r) => r.amount === 0))
})

test('payslipRows: not-employed days come first among deductions', () => {
  const rows = payslipRows({ ...slip, not_employed_days: 3, not_employed_amount: 862.62 })
  assert.equal(rows[2].label, 'Not yet / no longer employed (3 days)')
  assert.equal(rows[2].amount, -862.62)
})
