// @ts-nocheck - Node test file (run with: node --test lib/currentLineCore.test.ts), not part of the app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { chooseLine } from './currentLineCore.ts'

const line = (id, is_holder = false) => ({ id, account_id: id, label: id, plan_name: null, installation_status: null, is_holder, open_balance: 0 })

test('stored line kept', () => {
  assert.equal(chooseLine([line('a', true), line('b')], 'b')?.id, 'b')
})

test('stale stored line falls back to the first line (the active one, listed first)', () => {
  assert.equal(chooseLine([line('a'), line('b', true)], 'gone')?.id, 'a')
})

test('no stored line uses the first line, even when the main line is listed later', () => {
  assert.equal(chooseLine([line('a'), line('b', true)], null)?.id, 'a')
})

test('no lines gives null', () => {
  assert.equal(chooseLine([], 'a'), null)
})
