// @ts-nocheck - Node test file (run with: node --test lib/collectFilter.test.ts), not part of the app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { filterBills } from './collectFilter.ts'

const today = '2026-12-30'
const bills = [
  { id: 'end-late', days_overdue: 13, due_date: '2026-12-17', billing_schedule: 'end_of_month' },
  { id: 'end-today', days_overdue: 0, due_date: '2026-12-30', billing_schedule: 'end_of_month' },
  { id: 'end-later', days_overdue: 0, due_date: '2026-12-31', billing_schedule: 'end_of_month' },
  { id: 'mid-late', days_overdue: 2, due_date: '2026-12-28', billing_schedule: 'mid_month' },
  { id: 'mid-later', days_overdue: 0, due_date: '2027-01-15T00:00:00', billing_schedule: 'mid_month' },
  { id: 'none-later', days_overdue: 0, due_date: '2027-01-15', billing_schedule: null },
]
const run = (options) => filterBills(bills, { schedule: 'all', notDue: false, searching: false, today, ...options })
const ids = (options) => run(options).rows.map((b) => b.id)

test('without the filter, only due and overdue bills show', () => {
  assert.deepEqual(ids({}), ['end-late', 'end-today', 'mid-late'])
  assert.deepEqual(ids({ schedule: 'end_of_month' }), ['end-late', 'end-today'])
  assert.deepEqual(ids({ schedule: 'mid_month' }), ['mid-late'])
})

test('"Not yet due" is separate for each cycle', () => {
  assert.deepEqual(ids({ schedule: 'end_of_month', notDue: true }), ['end-later'])
  assert.deepEqual(ids({ schedule: 'mid_month', notDue: true }), ['mid-later'])
})

test('it does nothing under All', () => {
  assert.deepEqual(ids({ notDue: true }), ids({}))
})

test('a search shows everything it matches, whichever filter was on', () => {
  assert.equal(ids({ searching: true }).length, bills.length)
  assert.deepEqual(ids({ schedule: 'end_of_month', notDue: true, searching: true }), ['end-late', 'end-today', 'end-later'])
})

test('the numbers on the chips match the lists', () => {
  for (const schedule of ['mid_month', 'end_of_month']) {
    const { counts, dueCount, notDueCount } = run({ schedule })
    assert.equal(counts[schedule], ids({ schedule }).length)
    assert.equal(dueCount, ids({ schedule }).length)
    assert.equal(notDueCount, ids({ schedule, notDue: true }).length)
  }
})
