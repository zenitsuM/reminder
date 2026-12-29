// Pure domain logic: validation, progress, data mapping, and user-facing messages.
// Nothing here touches the DOM or the network, so it can be tested directly.

import { timeToMinutes, dayOfYear } from './dates.js';

export const PRIORITIES = ['high', 'medium', 'low'];
export const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
export const PRIORITY_LABELS = { high: 'High', medium: 'Medium', low: 'Low' };
export const DEFAULT_CATEGORIES = ['General', 'Work', 'Personal', 'Health', 'Home', 'Errands'];
export const MOODS = [
  { value: 1, label: 'Heavy' },
  { value: 2, label: 'Low' },
  { value: 3, label: 'Steady' },
  { value: 4, label: 'Good' },
  { value: 5, label: 'Bright' },
];
export const MOOD_VALUES = MOODS.map((mood) => mood.value);
export const JOURNAL_KEYS = ['gratitude', 'accomplished', 'improve', 'feeling'];
export const HABIT_SUGGESTIONS = ['Drink enough water', 'Move my body', 'Read or learn something', 'Take time for myself'];
export const LIMITS = { tasks: 200, activities: 100, habits: 60, text: 300, title: 120, name: 80, category: 40 };
export const PASSWORD_MIN_LENGTH = 8;

const AFFIRMATIONS = [
  'Small steps taken today still move you forward.',
  'Finishing what you started is its own kind of rest.',
  'You do not need a perfect day to have a good one.',
  'Consistency is built one honest check mark at a time.',
  'Write down what went well. It is easy to forget.',
  'A calm plan usually beats a busy one.',
  'Begin with the task you have been avoiding. The rest gets lighter.',
  'Give today what you can, and let tomorrow have its turn.',
];

const ok = (value) => ({ ok: true, value });
const fail = (error) => ({ ok: false, error });

export function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function emptyJournal() {
  return { gratitude: '', accomplished: '', improve: '', feeling: '' };
}

export function emptyDay(date) {
  return { id: null, updatedAt: null, date, tasks: [], schedule: [], habitChecks: {}, mood: null, journal: emptyJournal() };
}

export function hasDayContent(day) {
  return (
    day.tasks.length > 0 ||
    day.schedule.length > 0 ||
    Object.values(day.habitChecks).some(Boolean) ||
    day.mood !== null ||
    JOURNAL_KEYS.some((key) => String(day.journal[key] ?? '').trim() !== '')
  );
}

// Progress counts each task and each active habit as one unit, so the two carry equal weight.
export function computeStats(day, activeHabitIds) {
  const tasksTotal = day.tasks.length;
  const tasksDone = day.tasks.filter((task) => task.done).length;
  const habitsTotal = activeHabitIds.length;
  const habitsDone = activeHabitIds.filter((id) => day.habitChecks[id]).length;
  const units = tasksTotal + habitsTotal;
  return {
    tasksTotal,
    tasksDone,
    tasksRemaining: tasksTotal - tasksDone,
    habitsTotal,
    habitsDone,
    progress: units === 0 ? null : Math.round(((tasksDone + habitsDone) / units) * 100),
  };
}

// Returns the ids of schedule items that overlap another item. Touching at an edge is allowed.
export function findScheduleOverlaps(activities) {
  const spans = activities
    .map((item) => ({ id: item.id, start: timeToMinutes(item.start), end: timeToMinutes(item.end) }))
    .filter((span) => span.start !== null && span.end !== null)
    .sort((a, b) => a.start - b.start);
  const overlapping = new Set();
  spans.forEach((span, index) => {
    for (let next = index + 1; next < spans.length && spans[next].start < span.end; next++) {
      overlapping.add(span.id);
      overlapping.add(spans[next].id);
    }
  });
  return overlapping;
}

export function validateTask({ text, priority, category }) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) return fail('Write a short description for the task.');
  if (cleanText.length > LIMITS.text) return fail(`Keep tasks under ${LIMITS.text} characters.`);
  const cleanCategory = String(category ?? '').trim().slice(0, LIMITS.category) || 'General';
  return ok({
    text: cleanText,
    priority: PRIORITIES.includes(priority) ? priority : 'medium',
    category: cleanCategory,
  });
}

export function validateActivity({ title, start, end }) {
  const cleanTitle = String(title ?? '').trim();
  if (!cleanTitle) return fail('Name the activity.');
  if (cleanTitle.length > LIMITS.title) return fail(`Keep activity names under ${LIMITS.title} characters.`);
  const startMinutes = timeToMinutes(start);
  const endMinutes = timeToMinutes(end);
  if (startMinutes === null) return fail('Choose a start time.');
  if (endMinutes === null) return fail('Choose an end time.');
  if (endMinutes <= startMinutes) return fail('The end time must be later than the start time.');
  return ok({ title: cleanTitle, start, end });
}

export function validateHabitName(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return fail('Name the habit.');
  if (clean.length > LIMITS.name) return fail(`Keep habit names under ${LIMITS.name} characters.`);
  return ok(clean);
}

export function validateEmail(email) {
  const clean = String(email ?? '').trim();
  if (!clean) return fail('Enter your email address.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return fail('Enter a valid email address.');
  return ok(clean);
}

export function validatePassword(password) {
  if (String(password ?? '').length < PASSWORD_MIN_LENGTH) {
    return fail(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  return ok(password);
}

export function isNetworkFailure(error) {
  if (!error) return false;
  if (error instanceof TypeError) return true;
  return /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(String(error.message ?? ''));
}

export function friendlyAuthError(error) {
  if (isNetworkFailure(error)) return 'We could not reach the sign-in service. Check your connection and try again.';
  const message = String(error?.message ?? '').toLowerCase();
  if (error?.status === 429 || message.includes('rate limit') || message.includes('too many')) {
    return 'Too many attempts. Wait a few minutes, then try again.';
  }
  if (message.includes('invalid login credentials')) return 'The email or password is incorrect.';
  if (message.includes('email not confirmed')) return 'Confirm your email address first. Check your inbox for the confirmation link.';
  if (message.includes('already registered') || message.includes('already been registered')) {
    return 'An account with this email already exists. Sign in instead.';
  }
  if (message.includes('at least') && message.includes('character')) return 'Choose a longer password.';
  if (message.includes('expired') || message.includes('otp')) return 'This link has expired. Request a new password reset email.';
  return 'Something went wrong. Try again in a moment.';
}

export function friendlyDataError(error) {
  if (error?.code === 'network' || isNetworkFailure(error)) {
    return 'No connection. Your changes are still on screen and can be saved when you retry.';
  }
  if (error?.code === 'forbidden' || /jwt|expired/i.test(String(error?.message ?? ''))) {
    return 'Your session has ended. Sign in again to keep saving.';
  }
  return 'This change could not be saved. Retry in a moment.';
}

export function affirmationFor(dateKey) {
  return AFFIRMATIONS[dayOfYear(dateKey) % AFFIRMATIONS.length];
}

function normalizeTask(task) {
  return {
    id: typeof task.id === 'string' && task.id ? task.id : makeId(),
    text: String(task.text ?? ''),
    done: Boolean(task.done),
    priority: PRIORITIES.includes(task.priority) ? task.priority : 'medium',
    category: String(task.category || 'General'),
    createdAt: typeof task.createdAt === 'string' ? task.createdAt : null,
  };
}

function normalizeActivity(item) {
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId(),
    title: String(item.title ?? ''),
    start: String(item.start ?? ''),
    end: String(item.end ?? ''),
  };
}

// Converts a daily_records row into the in-memory day shape used by the app.
export function rowToDay(row) {
  const journal = emptyJournal();
  if (isPlainObject(row.journal)) {
    for (const key of JOURNAL_KEYS) {
      if (typeof row.journal[key] === 'string') journal[key] = row.journal[key];
    }
  }
  return {
    id: row.id ?? null,
    updatedAt: row.updated_at ?? null,
    date: row.record_date,
    tasks: Array.isArray(row.tasks) ? row.tasks.filter(isPlainObject).map(normalizeTask) : [],
    schedule: Array.isArray(row.schedule) ? row.schedule.filter(isPlainObject).map(normalizeActivity) : [],
    habitChecks: isPlainObject(row.habit_checks) ? { ...row.habit_checks } : {},
    mood: MOOD_VALUES.includes(row.mood) ? row.mood : null,
    journal,
  };
}

// The subset of columns written on every save.
export function dayToRow(day) {
  return {
    tasks: day.tasks,
    schedule: day.schedule,
    habit_checks: day.habitChecks,
    journal: day.journal,
    mood: day.mood,
  };
}
