import test from 'node:test';
import assert from 'node:assert/strict';
import { stateSchema } from '../src/lib/model.ts';
import { inventoryItemSchema } from '../src/lib/inventory.ts';
import { appearanceSchema } from '../src/lib/appearance-sync.ts';
import { demoInventory, demoState } from '../src/lib/demo.ts';

// Behaviour that a zod major upgrade can change without a type error.
test('stored data: missing fields get their defaults, unknown fields are dropped', () => {
  const { habitDays: _habitDays, projects: _projects, ...old } = demoState();
  const parsed = stateSchema.parse({ ...old, unknownField: 1 });
  assert.deepEqual([parsed.habitDays, parsed.projects, 'unknownField' in parsed], [{}, [], false]);
});

test('appearance: a partial set of preferences is valid, unknown keys are not', () => {
  assert.ok(appearanceSchema.safeParse({ values: { 'ritim-theme': 'dark' }, updatedAt: 1 }).success);
  assert.equal(appearanceSchema.safeParse({ values: { other: 'x' }, updatedAt: 1 }).success, false);
});

test('messages shown to the user stay readable', () => {
  const state = demoState();
  const bad = stateSchema.safeParse({ ...state, days: { '2026-02-30': Object.values(state.days)[0] } });
  assert.equal(bad.error.issues[0].message, 'Geçerli bir tarih gir.');
  const item = inventoryItemSchema.safeParse({ ...demoInventory()[0], quantity: 1.5 });
  assert.equal(item.error.issues[0].message, 'Adet tam sayı olmalı.');
});
