// @ts-nocheck - Node test file (run with: node --test lib/businessLock.test.ts), not part of the app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lockView, isLockError } from './businessLock.ts'

test('nothing when there is no row or the business is paid up', () => {
  assert.deepEqual(lockView(null), { kind: 'none' })
  assert.deepEqual(lockView({ locked: false, warning: false, lock_date: null, amount_due: 0 }), { kind: 'none' })
})

test('warning names the amount and the last day to pay', () => {
  assert.deepEqual(lockView({ locked: false, warning: true, lock_date: '2027-01-16', amount_due: 2500 }), {
    kind: 'warning',
    text: 'Your Bizoft bill of ₱2,500.00 is overdue. Pay by Jan 15 to avoid being locked out.',
  })
})

test('warning across a month end', () => {
  const v = lockView({ locked: false, warning: true, lock_date: '2027-02-01', amount_due: '2500.5' })
  assert.equal(v.text, 'Your Bizoft bill of ₱2,500.50 is overdue. Pay by Jan 31 to avoid being locked out.')
})

test('locked wins over warning', () => {
  assert.deepEqual(lockView({ locked: true, warning: true, lock_date: '2027-01-16', amount_due: 2500 }), { kind: 'locked' })
})

test('a business_locked refusal is recognised', () => {
  assert.equal(isLockError({ message: 'business_locked' }), true)
  assert.equal(isLockError({ message: 'feature_not_in_plan' }), false)
  assert.equal(isLockError(null), false)
})
