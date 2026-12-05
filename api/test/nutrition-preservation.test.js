// Synthetic data only. Run from the checkout root: node --test api/test/nutrition-preservation.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFoodServer, entry } from './food-helpers.mjs';

const uid = 'u_food_a';
const range = '?from=2026-10-08&to=2026-10-09';
const metrics = ['calories', 'protein_g', 'carbs_g', 'fat_g'];
const values = obj => metrics.map(k => obj[k]);
async function request(client, method, route, status, body) {
  const res = await client(method, route, { body });
  assert.equal(res.status, status, `${method} ${route}`);
  return res.body;
}
test('generic sync and cold API boot preserve two days of nutrition and current goals', async t => {
  const h = await startFoodServer(t);
  const ui = h.as(uid), svc = h.svc(uid);
  const goals = { calories: 2100, protein_g: 125, carbs_g: 250, fat_g: 70 };
  await request(ui, 'PUT', '/api/food/goals', 200, goals);
  const meals = [entry({ date: '2026-10-08', name: 'synthetic oats' }),
    entry({ date: '2026-10-09', name: 'synthetic rice', calories: 450.5, protein_g: 25, carbs_g: 60, fat_g: 12 })];
  const old = await request(ui, 'POST', '/api/food', 201, meals[0]);
  const prior = await request(ui, 'GET', '/api/data', 200);
  const added = await request(svc, 'POST', '/api/food', 201, meals[1]);
  const payload = { ...prior.state, unit: 'lb', foodLogs: [], nutritionGoals: { calories: 1 } };
  await request(ui, 'PUT', '/api/data', 409, { baseRev: prior.rev, state: payload });
  const latest = await request(ui, 'GET', '/api/data', 200);
  await request(ui, 'PUT', '/api/data', 200, { baseRev: latest.rev, state: payload });
  async function check(reader) {
    const state = await request(reader, 'GET', '/api/data', 200);
    assert.equal(state.state.unit, 'lb', 'ordinary state sync took effect');
    const { items } = await request(reader, 'GET', '/api/food' + range, 200);
    assert.deepEqual(items.map(x => x.id), [old.id, added.id]);
    for (const [i, row] of items.entries()) {
      assert.deepEqual(row, [old, added][i]);
      assert.deepEqual(values(row), values(meals[i]));
    }
    const { goals: readGoals } = await request(reader, 'GET', '/api/food/goals', 200);
    assert.deepEqual(values(readGoals), values(goals));
    const summary = await request(reader, 'GET', '/api/food/summary' + range, 200);
    assert.deepEqual(summary.goals, readGoals);
    assert.deepEqual(summary.totals, { entries: 2, calories: 750.5, protein_g: 35, carbs_g: 114, fat_g: 18 });
    assert.equal(summary.days_logged, 2);
    assert.deepEqual(summary.days.map(d => [d.date, d.entries, ...values(d)]), meals.map(m => [m.date, 1, ...values(m)]));
  }
  await check(ui);
  // Cold process, separate data directory. Copy only synthetic account metadata and persisted profile; no cache or credential files.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-food-baseline-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const file of ['db.json', `state-${uid}.json`]) fs.copyFileSync(path.join(h.dataDir, file), path.join(copy, file));
  const cold = await startFoodServer(t, { env: { DATA_DIR: copy } });
  await check(cold.svc(uid));
});
