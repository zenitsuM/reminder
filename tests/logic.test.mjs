import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toDateKey, addDays, isDateKey, monthBounds, formatClock, timeToMinutes, dayOfYear,
} from '../js/lib/dates.js';
import {
  computeStats, findScheduleOverlaps, validateTask, validateActivity, validateHabitName,
  validateEmail, validatePassword, friendlyAuthError, friendlyDataError, isNetworkFailure,
  rowToDay, dayToRow, hasDayContent, emptyDay, affirmationFor,
} from '../js/lib/logic.js';

test('date keys are local calendar days and roll across month and leap-year boundaries', () => {
  assert.equal(toDateKey(new Date(2026, 0, 31, 9)), '2026-01-31');
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('isDateKey rejects impossible dates and malformed strings', () => {
  assert.equal(isDateKey('2026-02-28'), true);
  assert.equal(isDateKey('2026-02-30'), false);
  assert.equal(isDateKey('2026-13-01'), false);
  assert.equal(isDateKey('2026-1-01'), false);
  assert.equal(isDateKey(null), false);
});

test('monthBounds returns the first and last day and leading blanks', () => {
  const feb2028 = monthBounds(2028, 1);
  assert.equal(feb2028.start, '2028-02-01');
  assert.equal(feb2028.end, '2028-02-29');
  assert.equal(feb2028.daysInMonth, 29);
  assert.equal(feb2028.leadingBlanks, new Date(2028, 1, 1).getDay());
});

test('time helpers parse valid times and format 12-hour labels', () => {
  assert.equal(timeToMinutes('06:30'), 390);
  assert.equal(timeToMinutes('24:00'), null);
  assert.equal(timeToMinutes('7:00'), null);
  assert.equal(formatClock('00:15'), '12:15 AM');
  assert.equal(formatClock('12:00'), '12:00 PM');
  assert.equal(formatClock('17:45'), '5:45 PM');
  assert.equal(formatClock('bad'), '');
});

test('dayOfYear is stable across daylight saving transitions', () => {
  assert.equal(dayOfYear('2026-01-01'), 1);
  assert.equal(dayOfYear('2026-12-31'), 365);
  assert.equal(typeof affirmationFor('2026-06-15'), 'string');
});

test('computeStats weighs tasks and active habits equally and ignores removed habits', () => {
  const day = {
    tasks: [{ done: true }, { done: false }, { done: true }],
    habitChecks: { h1: true, h2: false, gone: true },
  };
  const stats = computeStats(day, ['h1', 'h2']);
  assert.equal(stats.tasksTotal, 3);
  assert.equal(stats.tasksDone, 2);
  assert.equal(stats.tasksRemaining, 1);
  assert.equal(stats.habitsTotal, 2);
  assert.equal(stats.habitsDone, 1);
  assert.equal(stats.progress, 60); // (2 + 1) / (3 + 2)
});

test('computeStats returns null progress when there is nothing to track', () => {
  assert.equal(computeStats({ tasks: [], habitChecks: {} }, []).progress, null);
});

test('findScheduleOverlaps flags real overlaps but not back-to-back blocks', () => {
  const overlaps = findScheduleOverlaps([
    { id: 'a', start: '08:00', end: '09:00' },
    { id: 'b', start: '09:00', end: '10:00' },
    { id: 'c', start: '09:30', end: '10:30' },
    { id: 'd', start: '13:00', end: '14:00' },
  ]);
  assert.deepEqual([...overlaps].sort(), ['b', 'c']);
});

test('validateTask trims text, defaults category and priority, and rejects blanks', () => {
  assert.equal(validateTask({ text: '   ' }).ok, false);
  const ok = validateTask({ text: '  Pay rent  ', priority: 'urgent', category: '' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.text, 'Pay rent');
  assert.equal(ok.value.priority, 'medium');
  assert.equal(ok.value.category, 'General');
  assert.equal(validateTask({ text: 'x'.repeat(301) }).ok, false);
});

test('validateActivity requires times and an end after the start', () => {
  assert.equal(validateActivity({ title: 'Walk', start: '07:00', end: '07:00' }).ok, false);
  assert.equal(validateActivity({ title: 'Walk', start: '', end: '08:00' }).ok, false);
  assert.equal(validateActivity({ title: '', start: '07:00', end: '08:00' }).ok, false);
  const ok = validateActivity({ title: ' Walk ', start: '07:00', end: '08:00' });
  assert.deepEqual(ok.value, { title: 'Walk', start: '07:00', end: '08:00' });
});

test('validators for habits, email, and password give clear results', () => {
  assert.equal(validateHabitName('  ').ok, false);
  assert.equal(validateHabitName(' Read ').value, 'Read');
  assert.equal(validateEmail('not-an-email').ok, false);
  assert.equal(validateEmail('me@example.com').ok, true);
  assert.equal(validatePassword('short').ok, false);
  assert.equal(validatePassword('longenough').ok, true);
});

test('friendlyAuthError maps common Supabase messages to plain language', () => {
  assert.match(friendlyAuthError({ message: 'Invalid login credentials' }), /incorrect/);
  assert.match(friendlyAuthError({ message: 'User already registered' }), /already exists/);
  assert.match(friendlyAuthError({ message: 'Email not confirmed' }), /Confirm your email/);
  assert.match(friendlyAuthError({ status: 429, message: 'x' }), /Too many/);
  assert.match(friendlyAuthError(new TypeError('Failed to fetch')), /could not reach/);
  assert.match(friendlyAuthError({ message: 'something odd' }), /Something went wrong/);
});

test('network failures are detected and reported as connection problems', () => {
  assert.equal(isNetworkFailure(new TypeError('x')), true);
  assert.equal(isNetworkFailure({ message: 'fetch failed' }), true);
  assert.equal(isNetworkFailure({ message: 'row not found' }), false);
  assert.match(friendlyDataError({ code: 'network' }), /No connection/);
  assert.match(friendlyDataError({ code: 'forbidden' }), /Sign in again/);
});

test('rowToDay and dayToRow round-trip and tolerate malformed stored JSON', () => {
  const row = {
    id: 'r1', record_date: '2026-05-01', updated_at: '2026-05-01T10:00:00.123456+00:00',
    tasks: [{ id: 't1', text: 'Plan', done: true, priority: 'high', category: 'Work' }, 'bad'],
    schedule: [{ id: 's1', title: 'Gym', start: '06:00', end: '07:00' }],
    habit_checks: { h1: true },
    journal: { gratitude: 'Coffee', extra: 'ignored' },
    mood: 4,
  };
  const day = rowToDay(row);
  assert.equal(day.tasks.length, 1, 'non-object entries are dropped');
  assert.equal(day.journal.gratitude, 'Coffee');
  assert.equal(day.journal.extra, undefined);
  assert.equal(day.mood, 4);
  assert.equal(day.updatedAt, row.updated_at);

  const payload = dayToRow(day);
  assert.deepEqual(Object.keys(payload).sort(), ['habit_checks', 'journal', 'mood', 'schedule', 'tasks']);

  const broken = rowToDay({ record_date: '2026-05-02', tasks: 'oops', habit_checks: null, journal: [], mood: 9 });
  assert.deepEqual(broken.tasks, []);
  assert.deepEqual(broken.habitChecks, {});
  assert.equal(broken.mood, null);
});

test('hasDayContent is false for an empty day and true once anything is written', () => {
  const day = emptyDay('2026-05-03');
  assert.equal(hasDayContent(day), false);
  day.journal.improve = '   ';
  assert.equal(hasDayContent(day), false);
  day.journal.improve = 'Start earlier';
  assert.equal(hasDayContent(day), true);
});
