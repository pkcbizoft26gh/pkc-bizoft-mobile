// @ts-nocheck - Node test file (run with: node --test lib/checklists.test.ts), not part of the app build.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { completionBlockers, ruleFor } from './checklists.ts'

const allTicked = (type) => ruleFor(type).items.map(() => true)

test('an installation needs at least one photo, and no before/after', () => {
  const base = { ticked: allTicked('installation'), hasBeforePhoto: false, hasAfterPhoto: false, serialSaved: true }
  assert.deepEqual(completionBlockers('installation', { ...base, photoCount: 0 }), ['Add at least one photo of the installation'])
  assert.deepEqual(completionBlockers('installation', { ...base, photoCount: 1 }), [])
  assert.deepEqual(completionBlockers('installation', { ...base, photoCount: 5 }), [])
})

test('a repair still needs its after photo, not free photos', () => {
  const base = { ticked: allTicked('repair'), hasBeforePhoto: false, serialSaved: false }
  assert.deepEqual(completionBlockers('repair', { ...base, hasAfterPhoto: false }), ['Take the After photo'])
  assert.deepEqual(completionBlockers('repair', { ...base, hasAfterPhoto: true }), [])
})
