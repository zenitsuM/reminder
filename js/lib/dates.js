// Date and time helpers. Days are stored as local "YYYY-MM-DD" keys so that a date
// means the same day on every device, regardless of time zone conversions.

const pad = (value) => String(value).padStart(2, '0');
const KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function toDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDateKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  // Noon avoids daylight saving transitions moving the date to a neighbouring day.
  return new Date(year, month - 1, day, 12);
}

export function isDateKey(value) {
  return typeof value === 'string' && KEY_PATTERN.test(value) && toDateKey(parseDateKey(value)) === value;
}

export function addDays(key, amount) {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + amount);
  return toDateKey(date);
}

export function dateKeyFor(year, monthIndex, day) {
  return toDateKey(new Date(year, monthIndex, day, 12));
}

export function monthBounds(year, monthIndex) {
  const first = new Date(year, monthIndex, 1, 12);
  const last = new Date(year, monthIndex + 1, 0, 12);
  return {
    start: toDateKey(first),
    end: toDateKey(last),
    daysInMonth: last.getDate(),
    leadingBlanks: first.getDay(),
  };
}

export function formatLongDate(key) {
  return parseDateKey(key).toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });
}

export function formatMediumDate(key) {
  return parseDateKey(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatMonthTitle(year, monthIndex) {
  return new Date(year, monthIndex, 1, 12).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// Returns minutes after midnight for "HH:MM", or null when the value is not a valid time.
export function timeToMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function formatClock(value) {
  const minutes = timeToMinutes(value);
  if (minutes === null) return '';
  const hours24 = Math.floor(minutes / 60);
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${pad(minutes % 60)} ${hours24 < 12 ? 'AM' : 'PM'}`;
}

export function formatTimeOfDay(date) {
  return formatClock(`${pad(date.getHours())}:${pad(date.getMinutes())}`);
}

export function greetingFor(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function dayOfYear(key) {
  const date = parseDateKey(key);
  const start = new Date(date.getFullYear(), 0, 0, 12);
  return Math.round((date - start) / 86400000);
}
