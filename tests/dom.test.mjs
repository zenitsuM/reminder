// Drives the real index.html through jsdom. Only the Supabase client is replaced by an
// in-memory fake, so every rendering path and event handler runs as it does in the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createTodayView } from '../js/views/today.js';
import { createCalendarView } from '../js/views/calendar.js';
import { createHistoryView } from '../js/views/history.js';
import { createAuthScreen, wireRecovery } from '../js/auth.js';
import { createDayController, createHabitList } from '../js/store.js';
import { DataError } from '../js/data.js';
import { toDateKey, addDays } from '../js/lib/dates.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };
const clone = (value) => structuredClone(value);

function mountPage() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html, { url: 'https://daybloom.test/' });
  const dialog = window.document.getElementById('edit-dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => { dialog.removeAttribute('open'); dialog.dispatchEvent(new window.Event('close')); };
  window.confirm = () => true;
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.FormData = window.FormData;
  return window;
}

function fakeRepo() {
  const days = new Map();
  const habits = [];
  let seq = 0;
  let failure = null;
  const stamp = () => `t${String(++seq).padStart(6, '0')}`;
  return {
    days,
    habits,
    failNext(op, error) { failure = { op, error }; },
    async getDay(_u, date) {
      await tick();
      if (failure?.op === 'get') { const e = failure.error; failure = null; throw e; }
      return days.has(date) ? clone(days.get(date)) : null;
    },
    async insertDay(_u, date, fields) {
      await tick();
      if (failure?.op === 'insert') { const e = failure.error; failure = null; throw e; }
      if (days.has(date)) throw new DataError('duplicate', 'duplicate');
      const row = { id: `d${++seq}`, record_date: date, updated_at: stamp(), ...clone(fields) };
      days.set(date, row);
      return clone(row);
    },
    async updateDay(id, token, fields) {
      await tick();
      if (failure?.op === 'update') { const e = failure.error; failure = null; throw e; }
      const row = [...days.values()].find((r) => r.id === id);
      if (!row || row.updated_at !== token) return null;
      Object.assign(row, clone(fields), { updated_at: stamp() });
      return clone(row);
    },
    async getDaysInRange(_u, start, end) {
      await tick();
      return [...days.values()].filter((r) => r.record_date >= start && r.record_date <= end).map(clone);
    },
    async getRecentDays(_u, before, limit) {
      await tick();
      return [...days.values()]
        .filter((r) => !before || r.record_date < before)
        .sort((a, b) => (a.record_date < b.record_date ? 1 : -1))
        .slice(0, limit)
        .map(clone);
    },
    async listHabits() { await tick(); return habits.map(clone); },
    async createHabit(_u, name, sort_order) {
      await tick();
      const habit = { id: `h${++seq}`, name, sort_order };
      habits.push(habit);
      return clone(habit);
    },
    async renameHabit(id, name) {
      await tick();
      const habit = habits.find((h) => h.id === id);
      habit.name = name;
      return clone(habit);
    },
    async deleteHabit(id) {
      await tick();
      habits.splice(habits.findIndex((h) => h.id === id), 1);
    },
  };
}

async function buildApp(repo = fakeRepo()) {
  const window = mountPage();
  const doc = window.document;
  const session = { repo, userId: 'user-1', controller: null, habits: null, selectedDate: toDateKey() };
  session.habits = createHabitList({ repo, userId: 'user-1' });
  await session.habits.load();
  session.controller = createDayController({ repo, userId: 'user-1' });

  const navigations = [];
  const today = createTodayView({
    session,
    openDate: async (date) => {
      navigations.push(date);
      await session.controller.load(date);
      session.selectedDate = date;
      todayView.render();
    },
  });
  const todayView = today;
  today.init();
  session.controller.onStatus((status) => today.renderStatus(status));
  session.controller.onReload(() => today.render());
  await session.controller.load(session.selectedDate);
  today.render();
  return { window, doc, session, today, repo, navigations };
}

const text = (doc, id) => doc.getElementById(id).textContent.trim();
const submit = (window, form) => form.dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
const click = (element) => element.click();
const typeInto = (element, value) => { element.value = value; };

test('page loads with the correct initial visibility', () => {
  const window = mountPage();
  const doc = window.document;
  assert.equal(doc.getElementById('screen-loading').hidden, false, 'loading is shown until auth state is known');
  assert.equal(doc.getElementById('screen-auth').hidden, true);
  assert.equal(doc.getElementById('screen-app').hidden, true);
  assert.equal(doc.getElementById('today-content').hidden, true);
  assert.equal(doc.getElementById('view-calendar').hidden, true);
  assert.equal(doc.getElementById('view-history').hidden, true);
});

test('rendering the Today view shows the date, empty states, and a zero progress ring', async () => {
  const { doc } = await buildApp();
  assert.equal(doc.getElementById('today-content').hidden, false);
  assert.match(text(doc, 'task-list'), /No tasks yet/);
  assert.equal(text(doc, 'progress-value'), '0%');
  assert.match(text(doc, 'progress-hint'), /Add a task or habit/);
  assert.ok(doc.getElementById('today-date').textContent.length > 0);
  assert.match(doc.getElementById('habit-suggestions').textContent, /Drink enough water/);
  assert.equal(doc.getElementById('habit-suggestions').hidden, false);
});

test('adding a task saves it, validates blanks, and shows it under its category', async () => {
  const { window, doc, repo } = await buildApp();
  submit(window, doc.getElementById('task-form'));
  await settle();
  assert.match(text(doc, 'task-error'), /Write a short description/);

  typeInto(doc.getElementById('task-input'), '  Pay the electricity bill ');
  typeInto(doc.getElementById('task-category'), 'Home');
  doc.getElementById('task-priority').value = 'high';
  submit(window, doc.getElementById('task-form'));
  await settle();

  assert.equal(doc.getElementById('task-input').value, '');
  assert.match(doc.getElementById('task-list').textContent, /Pay the electricity bill/);
  assert.match(doc.getElementById('task-list').textContent, /Home/);
  assert.match(doc.getElementById('save-text').textContent, /Saved at/);
  const saved = [...repo.days.values()][0];
  assert.equal(saved.tasks[0].text, 'Pay the electricity bill');
  assert.equal(saved.tasks[0].priority, 'high');
});

test('completing a task updates progress and the open filter hides it', async () => {
  const { window, doc } = await buildApp();
  typeInto(doc.getElementById('task-input'), 'Write report');
  submit(window, doc.getElementById('task-form'));
  typeInto(doc.getElementById('task-input'), 'Call the bank');
  submit(window, doc.getElementById('task-form'));
  await settle();
  assert.equal(text(doc, 'stat-tasks'), '0 of 2');

  const checkbox = doc.querySelector('[data-action="toggle-task"]');
  checkbox.checked = true;
  checkbox.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle();
  assert.equal(text(doc, 'stat-tasks'), '1 of 2');
  assert.equal(text(doc, 'progress-value'), '50%');
  assert.equal(text(doc, 'stat-remaining'), '1');

  doc.querySelector('[data-filter="open"]').click();
  assert.doesNotMatch(doc.getElementById('task-list').textContent, /Write report/);
  assert.match(doc.getElementById('task-list').textContent, /Call the bank/);
  assert.equal(doc.querySelector('[data-filter="open"]').getAttribute('aria-pressed'), 'true');
});

test('editing a task through the dialog updates its text and deleting removes it', async () => {
  const { window, doc } = await buildApp();
  typeInto(doc.getElementById('task-input'), 'Draft proposal');
  submit(window, doc.getElementById('task-form'));
  await settle();

  doc.querySelector('[data-action="edit-task"]').click();
  assert.equal(doc.getElementById('edit-dialog').hasAttribute('open'), true);
  const field = doc.querySelector('#edit-fields [name="text"]');
  typeInto(field, '');
  submit(window, doc.getElementById('edit-form'));
  await settle();
  assert.match(text(doc, 'edit-error'), /Write a short description/);

  typeInto(field, 'Final proposal');
  submit(window, doc.getElementById('edit-form'));
  await settle();
  assert.equal(doc.getElementById('edit-dialog').hasAttribute('open'), false);
  assert.match(doc.getElementById('task-list').textContent, /Final proposal/);

  doc.querySelector('[data-action="delete-task"]').click();
  await settle();
  assert.match(text(doc, 'task-list'), /No tasks yet/);
});

test('the schedule validates times, saves activities, and flags overlaps', async () => {
  const { window, doc, repo } = await buildApp();
  typeInto(doc.getElementById('activity-title'), 'Deep work');
  typeInto(doc.getElementById('activity-start'), '10:00');
  typeInto(doc.getElementById('activity-end'), '09:00');
  submit(window, doc.getElementById('activity-form'));
  await settle();
  assert.match(text(doc, 'activity-error'), /end time must be later/);

  typeInto(doc.getElementById('activity-end'), '11:30');
  submit(window, doc.getElementById('activity-form'));
  typeInto(doc.getElementById('activity-title'), 'Team call');
  typeInto(doc.getElementById('activity-start'), '11:00');
  typeInto(doc.getElementById('activity-end'), '12:00');
  submit(window, doc.getElementById('activity-form'));
  await settle();

  const list = doc.getElementById('activity-list');
  assert.match(list.textContent, /10:00 AM to 11:30 AM/);
  assert.equal(list.querySelectorAll('.is-overlap').length, 2);
  assert.equal(list.querySelectorAll('.tag-warn').length, 2);
  assert.equal([...repo.days.values()][0].schedule.length, 2);
});

test('habits persist across dates and check-ins are saved per day', async () => {
  const { window, doc, repo, session, navigations } = await buildApp();
  doc.querySelector('[data-action="add-suggestion"]').click();
  await settle();
  assert.equal(session.habits.items.length, 1);
  assert.equal(doc.getElementById('habit-suggestions').hidden, true);

  const check = doc.querySelector('[data-action="toggle-habit"]');
  check.checked = true;
  check.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle();
  assert.equal(text(doc, 'stat-habits'), '1 of 1');
  assert.equal(doc.querySelector('.habit').classList.contains('is-done'), true);

  doc.getElementById('prev-day').click();
  await settle();
  assert.equal(navigations.length, 1);
  assert.equal(text(doc, 'stat-habits'), '0 of 1', 'the habit exists but was not checked on the earlier day');
  assert.match(doc.getElementById('today-greeting').textContent, /Looking back/);
  assert.equal(doc.querySelectorAll('[data-action="toggle-habit"]').length, 1);
  assert.ok(repo.habits.length === 1);
});

test('the mood selector and journal save explicitly and report success', async () => {
  const { window, doc, repo } = await buildApp();
  const mood = doc.querySelector('input[name="mood"][value="4"]');
  mood.checked = true;
  mood.dispatchEvent(new window.Event('change', { bubbles: true }));
  const gratitude = doc.getElementById('journal-gratitude');
  typeInto(gratitude, 'A quiet morning');
  gratitude.dispatchEvent(new window.Event('input', { bubbles: true }));
  click(doc.getElementById('journal-save'));
  await settle();

  assert.equal(text(doc, 'journal-message'), 'Reflection saved to your account.');
  const saved = [...repo.days.values()][0];
  assert.equal(saved.mood, 4);
  assert.equal(saved.journal.gratitude, 'A quiet morning');
});

test('a failed save shows the error, keeps the change on screen, and Retry saves it', async () => {
  const repo = fakeRepo();
  const { window, doc } = await buildApp(repo);
  repo.failNext('insert', new DataError('network', 'fetch failed'));
  typeInto(doc.getElementById('task-input'), 'Offline task');
  submit(window, doc.getElementById('task-form'));
  await settle();

  assert.match(text(doc, 'save-text'), /No connection/);
  assert.equal(doc.getElementById('retry-save').hidden, false);
  assert.match(doc.getElementById('task-list').textContent, /Offline task/);
  assert.equal(repo.days.size, 0);

  click(doc.getElementById('retry-save'));
  await settle();
  assert.equal(doc.getElementById('retry-save').hidden, true);
  assert.equal(repo.days.size, 1);
});

test('a change made on another device is reported and the latest version is shown', async () => {
  const repo = fakeRepo();
  const { window, doc, session } = await buildApp(repo);
  typeInto(doc.getElementById('task-input'), 'My task');
  submit(window, doc.getElementById('task-form'));
  await settle();

  const row = [...repo.days.values()][0];
  row.tasks = [{ id: 'phone', text: 'Written on the phone', done: false, priority: 'low', category: 'General' }];
  row.updated_at = 'changed-elsewhere';

  doc.getElementById('journal-feeling').value = 'Tired';
  session.controller.edit((d) => { d.mood = 2; });
  await session.controller.persist();
  await settle();

  assert.match(text(doc, 'save-text'), /updated on another device/);
  assert.match(doc.getElementById('task-list').textContent, /Written on the phone/);
  assert.doesNotMatch(doc.getElementById('task-list').textContent, /My task/);
});

test('the calendar marks saved days, and selecting one opens it', async () => {
  const repo = fakeRepo();
  const today = toDateKey();
  repo.days.set(today, {
    id: 'cal1', record_date: today, updated_at: 'x',
    tasks: [{ id: 'a', text: 'Done', done: true, priority: 'low', category: 'General' }, { id: 'b', text: 'Open', done: false, priority: 'low', category: 'General' }],
    schedule: [], habit_checks: {}, journal: {}, mood: null,
  });
  const window = mountPage();
  const doc = window.document;
  const session = { repo, userId: 'user-1', selectedDate: today, habits: createHabitList({ repo, userId: 'user-1' }) };
  await session.habits.load();
  const picked = [];
  const calendar = createCalendarView({ session, onPickDate: (date) => picked.push(date) });
  calendar.init();
  await calendar.refresh();

  const cell = doc.querySelector(`[data-date="${today}"]`);
  assert.equal(cell.classList.contains('has-record'), true);
  assert.equal(cell.classList.contains('is-today'), true);
  assert.match(cell.getAttribute('aria-label'), /1 of 2 tasks done/);
  assert.match(doc.getElementById('calendar-summary').textContent, /1 of \d+ days have saved records/);
  cell.click();
  assert.deepEqual(picked, [today]);
});

test('the history view lists saved days with their completed tasks and a habit grid', async () => {
  const repo = fakeRepo();
  const yesterday = addDays(toDateKey(), -1);
  repo.days.set(yesterday, {
    id: 'hy', record_date: yesterday, updated_at: 'x',
    tasks: [{ id: 'a', text: 'Ship the draft', done: true, priority: 'high', category: 'Work' }],
    schedule: [], habit_checks: {}, journal: { accomplished: 'Finished the outline' }, mood: 3,
  });
  const window = mountPage();
  const doc = window.document;
  const session = { repo, userId: 'user-1', selectedDate: toDateKey(), habits: createHabitList({ repo, userId: 'user-1' }) };
  await session.habits.load();
  repo.habits.push({ id: 'hab1', name: 'Read', sort_order: 0 });
  await session.habits.load();
  const opened = [];
  const history = createHistoryView({ session, onPickDate: (d) => opened.push(d), onToday: () => opened.push('today') });
  history.init();
  await history.refresh();

  const list = doc.getElementById('history-list');
  assert.match(list.textContent, /Completed: Ship the draft/);
  assert.match(list.textContent, /Finished the outline/);
  assert.match(list.textContent, /Mood: Steady/);
  assert.equal(doc.querySelectorAll('.hg-row').length >= 2, true);
  assert.equal(doc.getElementById('history-empty').hidden, true);

  list.querySelector('[data-open-date]').click();
  doc.getElementById('history-today').click();
  assert.deepEqual(opened, [yesterday, 'today']);
});

test('history shows an empty message when nothing has been saved', async () => {
  const repo = fakeRepo();
  const window = mountPage();
  const doc = window.document;
  const session = { repo, userId: 'user-1', selectedDate: toDateKey(), habits: createHabitList({ repo, userId: 'user-1' }) };
  await session.habits.load();
  const history = createHistoryView({ session, onPickDate() {}, onToday() {} });
  history.init();
  await history.refresh();
  assert.equal(doc.getElementById('history-empty').hidden, false);
  assert.equal(doc.getElementById('habit-grid-empty').hidden, false);
});

function authFixture({ signInError = null, signUpSession = null } = {}) {
  const window = mountPage();
  const doc = window.document;
  const calls = [];
  const client = {
    auth: {
      signInWithPassword: async (args) => { calls.push(['signIn', args]); return { error: signInError }; },
      resetPasswordForEmail: async (email, options) => { calls.push(['reset', email, options]); return { error: null }; },
      signUp: async (args) => { calls.push(['signUp', args]); return { data: { session: signUpSession }, error: null }; },
      updateUser: async (args) => { calls.push(['update', args]); return { error: null }; },
    },
  };
  const screen = createAuthScreen({
    getClient: () => client,
    refs: {
      tablist: doc.getElementById('auth-tabs'),
      tabs: [...doc.querySelectorAll('#auth-tabs [data-auth-mode]')],
      title: doc.getElementById('auth-title'),
      lead: doc.getElementById('auth-lead'),
      form: doc.getElementById('auth-form'),
      email: doc.getElementById('auth-email'),
      passwordField: doc.getElementById('auth-password-field'),
      password: doc.getElementById('auth-password'),
      passwordHint: doc.getElementById('auth-password-hint'),
      submit: doc.getElementById('auth-submit'),
      switchButton: doc.getElementById('auth-switch'),
      message: doc.getElementById('auth-message'),
    },
  });
  screen.init();
  return { window, doc, calls, client };
}

test('sign in validates input, calls Supabase, and shows friendly errors', async () => {
  const { window, doc, calls } = authFixture();
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.match(doc.getElementById('auth-message').textContent, /valid email|Enter your email/);

  typeInto(doc.getElementById('auth-email'), 'me@example.com');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.match(doc.getElementById('auth-message').textContent, /Enter your password/);

  typeInto(doc.getElementById('auth-password'), 'secret-pass');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.deepEqual(calls[0], ['signIn', { email: 'me@example.com', password: 'secret-pass' }]);
});

test('sign in shows the friendly message for wrong credentials', async () => {
  const { window, doc } = authFixture({ signInError: { message: 'Invalid login credentials' } });
  typeInto(doc.getElementById('auth-email'), 'me@example.com');
  typeInto(doc.getElementById('auth-password'), 'wrong-pass');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.equal(doc.getElementById('auth-message').textContent, 'The email or password is incorrect.');
  assert.equal(doc.getElementById('auth-message').dataset.tone, 'error');
});

test('create account enforces the password length and reports the confirmation step', async () => {
  const { window, doc, calls } = authFixture();
  doc.querySelector('[data-auth-mode="signup"]').click();
  assert.equal(doc.getElementById('auth-password-hint').hidden, false);
  typeInto(doc.getElementById('auth-email'), 'new@example.com');
  typeInto(doc.getElementById('auth-password'), 'short');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.match(doc.getElementById('auth-message').textContent, /at least 8/);
  assert.equal(calls.length, 0);

  typeInto(doc.getElementById('auth-password'), 'longenough1');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.match(doc.getElementById('auth-message').textContent, /confirmation link/);
});

test('forgot password sends a reset link that returns to this page', async () => {
  const { window, doc, calls } = authFixture();
  doc.getElementById('auth-switch').click();
  assert.equal(doc.getElementById('auth-password-field').hidden, true);
  assert.equal(doc.getElementById('auth-switch').textContent, 'Back to sign in');
  typeInto(doc.getElementById('auth-email'), 'me@example.com');
  submit(window, doc.getElementById('auth-form'));
  await settle();
  assert.equal(calls[0][0], 'reset');
  assert.equal(calls[0][1], 'me@example.com');
  assert.equal(calls[0][2].redirectTo, 'https://daybloom.test/');
  assert.match(doc.getElementById('auth-message').textContent, /reset link is on its way/);
});

test('the new-password form requires a match and then completes recovery', async () => {
  const window = mountPage();
  const doc = window.document;
  const calls = [];
  let finished = false;
  const client = { auth: { updateUser: async (args) => { calls.push(args); return { error: null }; } } };
  wireRecovery({
    getClient: () => client,
    onDone: () => { finished = true; },
    refs: {
      form: doc.getElementById('recovery-form'),
      password: doc.getElementById('recovery-password'),
      confirm: doc.getElementById('recovery-confirm'),
      submit: doc.getElementById('recovery-submit'),
      message: doc.getElementById('recovery-message'),
    },
  });
  typeInto(doc.getElementById('recovery-password'), 'newpassword1');
  typeInto(doc.getElementById('recovery-confirm'), 'different11');
  submit(window, doc.getElementById('recovery-form'));
  await settle();
  assert.match(doc.getElementById('recovery-message').textContent, /do not match/);
  assert.equal(calls.length, 0);

  typeInto(doc.getElementById('recovery-confirm'), 'newpassword1');
  submit(window, doc.getElementById('recovery-form'));
  await settle();
  assert.deepEqual(calls, [{ password: 'newpassword1' }]);
  assert.equal(finished, true);
});
