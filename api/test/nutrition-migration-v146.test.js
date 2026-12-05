// Synthetic fixture only. Validates pre-write preservation and post-write cold restart persistence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startFoodServer, entry } from './food-helpers.mjs';

const uid = 'u_food_a';
const range = '?from=2026-10-08&to=2026-10-10';
const metrics = ['calories', 'protein_g', 'carbs_g', 'fat_g'];
const values = obj => metrics.map(k => obj[k]);

async function request(client, method, route, status, body) {
  const res = await client(method, route, { body });
  assert.equal(res.status, status, `${method} ${route}`);
  return res.body;
}

test('v1.4.6 migration fixture preserves nutrition/history/goals and routine+rev before writes, then persists new writes across cold restart', async t => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-v146-fixture-'));
  t.after(() => fs.rmSync(fixtureDir, { recursive: true, force: true }));

  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(fixtureDir, 'secret'), secret, { mode: 0o600 });

  const users = [{ id: uid, name: 'Synthetic User', created: new Date().toISOString() }];
  fs.writeFileSync(path.join(fixtureDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));

  const baselineGoals = { calories: 2100, protein_g: 130, carbs_g: 240, fat_g: 70, updated_at: '2026-10-08T09:00:00.000Z' };
  const baselineMeals = [
    {
      id: 'food-1',
      date: '2026-10-08',
      meal: 'breakfast',
      name: 'synthetic oats',
      quantity: 90,
      unit: 'g',
      calories: 320,
      protein_g: 12,
      carbs_g: 52,
      fat_g: 6,
      version: 1,
      created_at: '2026-10-08T08:00:00.000Z'
    },
    {
      id: 'food-2',
      date: '2026-10-09',
      meal: 'lunch',
      name: 'synthetic rice',
      quantity: 200,
      unit: 'g',
      calories: 440,
      protein_g: 23,
      carbs_g: 61,
      fat_g: 10,
      version: 1,
      created_at: '2026-10-09T12:00:00.000Z'
    }
  ];

  const baselineState = {
    _rev: 11,
    unit: 'kg',
    routines: [{ id: 'routine-keep', name: 'Keep', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80 }] }],
    workouts: [{ id: 'w-keep', d: '2026-10-07', routineId: 'routine-keep', entries: [{ id: '0025', sets: [{ w: 80, r: 5, done: true }] }] }],
    foodLogs: baselineMeals,
    nutritionGoals: baselineGoals
  };
  fs.writeFileSync(path.join(fixtureDir, `state-${uid}.json`), JSON.stringify(baselineState));

  const firstBoot = await startFoodServer(t, { env: { DATA_DIR: fixtureDir } });
  const client = firstBoot.svc(uid);

  // BEFORE any new writes: verify preservation from fixture.
  const dataBefore = await request(client, 'GET', '/api/data', 200);
  assert.equal(dataBefore.rev, 11);
  assert.deepEqual(dataBefore.state.routines.map(r => r.id), ['routine-keep']);

  const beforeFood = await request(client, 'GET', '/api/food' + range, 200);
  assert.deepEqual(beforeFood.items.map(x => x.id), ['food-1', 'food-2']);
  assert.deepEqual(beforeFood.items.map(values), baselineMeals.map(values));

  const beforeGoals = await request(client, 'GET', '/api/food/goals', 200);
  assert.deepEqual(values(beforeGoals.goals), values(baselineGoals));

  const beforeSummary = await request(client, 'GET', '/api/food/summary' + range, 200);
  assert.deepEqual(beforeSummary.goals, beforeGoals.goals);
  assert.deepEqual(beforeSummary.totals, {
    entries: 2,
    calories: 760,
    protein_g: 35,
    carbs_g: 113,
    fat_g: 16
  });
  assert.equal(beforeSummary.days_logged, 2);

  // New writes on candidate.
  const newMeal = entry({
    date: '2026-10-10',
    meal: 'dinner',
    name: 'synthetic sandwich',
    quantity: 1,
    unit: 'serving',
    calories: 500,
    protein_g: 30,
    carbs_g: 50,
    fat_g: 20
  });
  const created = await request(client, 'POST', '/api/food', 201, newMeal);
  const updatedGoals = { calories: 2200, protein_g: 150, carbs_g: 245, fat_g: 75 };
  await request(client, 'PUT', '/api/food/goals', 200, updatedGoals);

  const afterWrite = await request(client, 'GET', '/api/food' + range, 200);
  assert.deepEqual(afterWrite.items.map(x => x.id), ['food-1', 'food-2', created.id]);

  const dataAfterWrites = await request(client, 'GET', '/api/data', 200);
  assert.equal(dataAfterWrites.rev, dataBefore.rev + 2);

  // Cold restart on same isolated fixture copy and re-validate persistence.
  const secondBoot = await startFoodServer(t, { env: { DATA_DIR: fixtureDir } });
  const coldClient = secondBoot.svc(uid);

  const coldData = await request(coldClient, 'GET', '/api/data', 200);
  assert.equal(coldData.rev, dataAfterWrites.rev);
  assert.deepEqual(coldData.state.routines.map(r => r.id), ['routine-keep']);

  const coldFood = await request(coldClient, 'GET', '/api/food' + range, 200);
  assert.deepEqual(coldFood.items.map(x => x.id), ['food-1', 'food-2', created.id]);
  assert.deepEqual(coldFood.items.map(values), [
    values(baselineMeals[0]),
    values(baselineMeals[1]),
    values(newMeal)
  ]);

  const coldGoals = await request(coldClient, 'GET', '/api/food/goals', 200);
  assert.deepEqual(values(coldGoals.goals), values(updatedGoals));

  const coldSummary = await request(coldClient, 'GET', '/api/food/summary' + range, 200);
  assert.deepEqual(coldSummary.goals, coldGoals.goals);
  assert.deepEqual(coldSummary.totals, {
    entries: 3,
    calories: 1260,
    protein_g: 65,
    carbs_g: 163,
    fat_g: 36
  });
  assert.equal(coldSummary.days_logged, 3);
});
