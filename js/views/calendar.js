// Monthly calendar. Each day shows its saved task and habit progress when a record exists.

import { monthBounds, dateKeyFor, formatMonthTitle, formatLongDate, toDateKey } from '../lib/dates.js';
import { rowToDay, computeStats, hasDayContent, friendlyDataError } from '../lib/logic.js';
import { $, escapeHtml as esc, setNotice } from '../ui.js';

export function createCalendarView({ session, onPickDate }) {
  const refs = {
    title: $('#calendar-title'),
    prev: $('#calendar-prev'),
    next: $('#calendar-next'),
    thisMonth: $('#calendar-today'),
    grid: $('#calendar-grid'),
    summary: $('#calendar-summary'),
  };
  const now = new Date();
  let cursor = { year: now.getFullYear(), month: now.getMonth() };
  let requestId = 0;

  function moveTo(date) {
    cursor = { year: date.getFullYear(), month: date.getMonth() };
    refresh();
  }

  async function refresh() {
    const id = ++requestId;
    const { start, end, daysInMonth, leadingBlanks } = monthBounds(cursor.year, cursor.month);
    refs.title.textContent = formatMonthTitle(cursor.year, cursor.month);
    if (!session.repo) return;

    let rows;
    try {
      rows = await session.repo.getDaysInRange(session.userId, start, end);
    } catch (error) {
      if (id === requestId) {
        refs.grid.innerHTML = '';
        setNotice(refs.summary, friendlyDataError(error), 'error');
      }
      return;
    }
    if (id !== requestId) return;
    setNotice(refs.summary);

    const habitIds = session.habits?.items.map((habit) => habit.id) ?? [];
    const records = new Map(rows.map((row) => [row.record_date, rowToDay(row)]));
    const today = toDateKey();
    const selected = session.selectedDate;

    let html = '';
    for (let blank = 0; blank < leadingBlanks; blank++) {
      html += '<span class="day-empty" aria-hidden="true"></span>';
    }

    let withRecords = 0;
    let progressTotal = 0;
    let progressDays = 0;
    for (let number = 1; number <= daysInMonth; number++) {
      const key = dateKeyFor(cursor.year, cursor.month, number);
      const record = records.get(key);
      const hasRecord = Boolean(record) && hasDayContent(record);
      const stats = hasRecord ? computeStats(record, habitIds) : null;
      if (hasRecord) withRecords++;
      if (stats && stats.progress !== null) {
        progressTotal += stats.progress;
        progressDays++;
      }
      const classes = [
        'day',
        key === today ? 'is-today' : '',
        key === selected ? 'is-selected' : '',
        hasRecord ? 'has-record' : '',
      ].filter(Boolean).join(' ');
      const label = hasRecord
        ? `${formatLongDate(key)}. ${stats.tasksDone} of ${stats.tasksTotal} tasks done, ${stats.habitsDone} of ${stats.habitsTotal} habits checked.`
        : `${formatLongDate(key)}. No saved record.`;

      html += `<button type="button" class="${classes}" data-date="${key}" aria-label="${esc(label)}">
        <span class="day-top">
          <span class="day-num">${number}</span>
          ${hasRecord ? '<span class="record-dot" aria-hidden="true"></span>' : ''}
        </span>
        ${hasRecord ? `<span class="day-count" aria-hidden="true">${stats.tasksDone}/${stats.tasksTotal} tasks</span>` : ''}
        ${stats && stats.progress !== null ? `<span class="meter" aria-hidden="true"><span class="meter-fill" data-width="${stats.progress}"></span></span>` : ''}
      </button>`;
    }
    refs.grid.innerHTML = html;
    refs.grid.querySelectorAll('[data-width]').forEach((element) => {
      element.style.width = `${element.dataset.width}%`;
    });

    const average = progressDays ? Math.round(progressTotal / progressDays) : null;
    refs.summary.textContent = `${withRecords} of ${daysInMonth} days have saved records.`
      + (average === null ? '' : ` Average progress this month: ${average}%.`);
  }

  function init() {
    refs.prev.addEventListener('click', () => moveTo(new Date(cursor.year, cursor.month - 1, 1)));
    refs.next.addEventListener('click', () => moveTo(new Date(cursor.year, cursor.month + 1, 1)));
    refs.thisMonth.addEventListener('click', () => moveTo(new Date()));
    refs.grid.addEventListener('click', (event) => {
      const cell = event.target.closest('[data-date]');
      if (cell) onPickDate(cell.dataset.date);
    });
  }

  return { init, refresh };
}
