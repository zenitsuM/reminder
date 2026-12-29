// Checks the Supabase repository against a fake query builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRepository, DataError } from '../js/data.js';

// Minimal chainable builder. Every call returns the same object; awaiting it yields `result`.
function builder(result) {
  const calls = [];
  const proxy = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve, reject) => {
          if (result instanceof Error) return Promise.resolve().then(() => reject(result));
          return Promise.resolve(result).then(resolve, reject);
        };
      }
      return (...args) => { calls.push([prop, ...args]); return proxy; };
    },
  });
  proxy.calls = calls;
  return proxy;
}

const fakeClient = (result) => ({ from: () => builder(result) });

test('updateDay returns null when no row matched, which signals a conflict', async () => {
  const repo = createRepository(fakeClient({ data: [], error: null }));
  assert.equal(await repo.updateDay('row-1', '2026-05-01T10:00:00Z', {}), null);
});

test('updateDay returns the updated row when the token matched', async () => {
  const repo = createRepository(fakeClient({ data: [{ id: 'row-1', updated_at: 'new' }], error: null }));
  const row = await repo.updateDay('row-1', 'old', {});
  assert.equal(row.updated_at, 'new');
});

test('database errors are mapped to stable codes', async () => {
  const dup = createRepository(fakeClient({ data: null, error: { code: '23505', message: 'duplicate key' } }));
  await assert.rejects(dup.insertDay('u', '2026-05-01', {}), (e) => e instanceof DataError && e.code === 'duplicate');

  const forbidden = createRepository(fakeClient({ data: null, error: { code: '42501', message: 'denied' } }));
  await assert.rejects(forbidden.getDay('u', '2026-05-01'), (e) => e.code === 'forbidden');

  const offline = createRepository(fakeClient(new TypeError('Failed to fetch')));
  await assert.rejects(offline.getDay('u', '2026-05-01'), (e) => e.code === 'network');
});

test('list queries return empty arrays rather than null', async () => {
  const repo = createRepository(fakeClient({ data: null, error: null }));
  assert.deepEqual(await repo.getDaysInRange('u', '2026-05-01', '2026-05-31'), []);
  assert.deepEqual(await repo.getRecentDays('u', null, 30), []);
  assert.deepEqual(await repo.listHabits('u'), []);
});
