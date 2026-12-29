// Exercises the day controller against an in-memory fake of the Supabase repository.
// The fake mirrors the real rules: updates only apply when updated_at still matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDayController, createHabitList } from '../js/store.js';
import { DataError } from '../js/data.js';

let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 4, 1, 10, 0, clock++)).toISOString();

function createFakeServer() {
  const rows = new Map(); // key: date
  const calls = { insert: 0, update: 0, get: 0 };
  const failures = { next: null };
  let ids = 0;

  const repo = {
    calls,
    failures,
    rows,
    async getDay(_userId, date) {
      calls.get++;
      await Promise.resolve();
      if (failures.next?.op === 'get') throw failures.next.error;
      const row = rows.get(date);
      return row ? structuredClone(row) : null;
    },
    async insertDay(_userId, date, fields) {
      calls.insert++;
      await Promise.resolve();
      if (failures.next?.op === 'insert') { const e = failures.next.error; failures.next = null; throw e; }
      if (rows.has(date)) throw new DataError('duplicate', 'duplicate key', null);
      const row = { id: `row-${++ids}`, record_date: date, updated_at: stamp(), ...structuredClone(fields) };
      rows.set(date, row);
      return structuredClone(row);
    },
    async updateDay(id, expectedUpdatedAt, fields) {
      calls.update++;
      await Promise.resolve();
      if (failures.next?.op === 'update') { const e = failures.next.error; failures.next = null; throw e; }
      const row = [...rows.values()].find((r) => r.id === id);
      if (!row || row.updated_at !== expectedUpdatedAt) return null;
      Object.assign(row, structuredClone(fields), { updated_at: stamp() });
      return structuredClone(row);
    },
    // Another device writes directly to the server.
    externalWrite(date, changes) {
      const row = rows.get(date);
      Object.assign(row, structuredClone(changes), { updated_at: stamp() });
    },
  };
  return repo;
}

const USER = 'user-1';

test('first change creates the record, later changes update it with the expected token', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-01');
  assert.equal(controller.day.id, null);

  await controller.mutate((d) => d.tasks.push({ id: 't1', text: 'Plan', done: false, priority: 'high', category: 'Work' }));
  assert.equal(server.calls.insert, 1);
  assert.ok(controller.day.id, 'id stored after insert');
  assert.equal(controller.status.state, 'saved');

  await controller.mutate((d) => { d.tasks[0].done = true; });
  assert.equal(server.calls.update, 1);
  assert.equal(server.rows.get('2026-05-01').tasks[0].done, true);
});

test('an empty day never creates a row', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-02');
  await controller.persist();
  assert.equal(server.calls.insert, 0);
  assert.equal(server.rows.size, 0);
  assert.equal(controller.status.state, 'idle');
});

test('switching dates loads the other day and never mixes data between them', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-01');
  await controller.mutate((d) => d.tasks.push({ id: 'a', text: 'Only on the first day', done: false, priority: 'low', category: 'General' }));
  assert.equal(await controller.flush(), true);

  await controller.load('2026-05-02');
  assert.equal(controller.day.date, '2026-05-02');
  assert.equal(controller.day.tasks.length, 0, 'second day starts empty');
  await controller.mutate((d) => d.habitChecks.h1 = true);
  assert.equal(server.rows.get('2026-05-01').tasks.length, 1, 'first day untouched');
  assert.equal(server.rows.get('2026-05-02').habit_checks.h1, true);
});

test('a failed load keeps the previous day in place and does not switch the controller', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-01');
  await controller.mutate((d) => d.mood = 4);
  server.failures.next = { op: 'get', error: new DataError('network', 'fetch failed') };
  await assert.rejects(controller.load('2026-05-09'), DataError);
  assert.equal(controller.day.date, '2026-05-01');
});

test('a slow earlier load cannot overwrite a newer date selection', async () => {
  const server = createFakeServer();
  server.rows.set('2026-06-01', { id: 'slow', record_date: '2026-06-01', tasks: [{ id: 'x', text: 'slow', done: false }], updated_at: stamp() });
  server.rows.set('2026-06-02', { id: 'fast', record_date: '2026-06-02', tasks: [], updated_at: stamp() });
  const originalGet = server.getDay;
  server.getDay = async (userId, date) => {
    if (date === '2026-06-01') await new Promise((resolve) => setTimeout(resolve, 30));
    return originalGet(userId, date);
  };
  const controller = createDayController({ repo: server, userId: USER });
  const first = controller.load('2026-06-01');
  const second = controller.load('2026-06-02');
  await Promise.all([first, second]);
  assert.equal(controller.day.date, '2026-06-02');
  assert.equal(controller.day.tasks.length, 0);
});

test('a network failure marks the save as failed, keeps changes on screen, and retry succeeds', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-03');
  server.failures.next = { op: 'insert', error: new DataError('network', 'fetch failed') };
  await controller.mutate((d) => d.tasks.push({ id: 'k', text: 'Keep me', done: false, priority: 'medium', category: 'General' }));

  assert.equal(controller.status.state, 'error');
  assert.match(controller.status.message, /No connection/);
  assert.equal(controller.day.tasks.length, 1, 'change is still on screen');
  assert.equal(controller.hasUnsaved(), true);
  assert.equal(server.rows.size, 0, 'nothing reached the server');

  await controller.retry();
  assert.equal(controller.status.state, 'saved');
  assert.equal(server.rows.get('2026-05-03').tasks[0].text, 'Keep me');
});

test('a change made on another device is detected, reloaded, and reported instead of overwritten', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-04');
  await controller.mutate((d) => d.tasks.push({ id: 'a', text: 'Mine', done: false, priority: 'low', category: 'General' }));

  server.externalWrite('2026-05-04', { tasks: [{ id: 'b', text: 'From phone', done: false, priority: 'low', category: 'General' }] });

  let reloads = 0;
  controller.onReload(() => { reloads++; });
  await controller.mutate((d) => { d.mood = 2; });

  assert.equal(controller.status.state, 'conflict');
  assert.equal(reloads, 1);
  assert.equal(controller.day.tasks[0].text, 'From phone', 'latest server version is shown');
  assert.equal(server.rows.get('2026-05-04').mood, null, 'stale local edit was not written');
});

test('rapid edits are coalesced into saves that always send the latest state', async () => {
  const server = createFakeServer();
  const controller = createDayController({ repo: server, userId: USER });
  await controller.load('2026-05-05');
  await controller.mutate((d) => d.tasks.push({ id: 'z', text: 'One', done: false, priority: 'low', category: 'General' }));
  const burst = [];
  for (let i = 0; i < 5; i++) burst.push(controller.mutate((d) => { d.journal.gratitude = `note ${i}`; }));
  await Promise.all(burst);
  await controller.flush();
  assert.equal(controller.hasUnsaved(), false);
  assert.equal(server.rows.get('2026-05-05').journal.gratitude, 'note 4');
  assert.ok(server.calls.update <= 6, `at most one update per change, got ${server.calls.update}`);
});

test('habit list persists definitions across dates and sorts new habits last', async () => {
  const rowsById = new Map();
  const repo = {
    async listHabits() { return [...rowsById.values()].sort((a, b) => a.sort_order - b.sort_order); },
    async createHabit(_u, name, sort_order) { const row = { id: `h${rowsById.size + 1}`, name, sort_order }; rowsById.set(row.id, row); return row; },
    async renameHabit(id, name) { const row = { ...rowsById.get(id), name }; rowsById.set(id, row); return row; },
    async deleteHabit(id) { rowsById.delete(id); },
  };
  const habits = createHabitList({ repo, userId: USER });
  await habits.load();
  await habits.add('Read');
  await habits.add('Walk');
  assert.deepEqual(habits.items.map((h) => h.name), ['Read', 'Walk']);
  await habits.rename('h1', 'Read 20 minutes');
  await habits.remove('h2');
  assert.deepEqual(habits.items.map((h) => h.name), ['Read 20 minutes']);
});
