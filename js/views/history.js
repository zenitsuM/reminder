// History: a 14-day habit grid and a paginated list of saved days.

import { addDays, toDateKey, formatLongDate, formatMediumDate, parseDateKey } from '../lib/dates.js';
import { MOODS, rowToDay, hasDayContent, computeStats, friendlyDataError, JOURNAL_KEYS } from '../lib/logic.js';
import { $, escapeHtml as esc, icon, setNotice } from '../ui.js';

const PAGE_SIZE = 30;
const GRID_DAYS = 14;
const NOTE_LIMIT = 180;

export function createHistoryView({ session, onPickDate, onToday }) {
  const refs = {
    todayButton: $('#history-today'),
    habitGrid: $('#habit-grid'),
    habitEmpty: $('#habit-grid-empty'),
    list: $('#history-list'),
    empty: $('#history-empty'),
    error: $('#history-error'),
    more: $('#history-more'),
  };
  let oldestDate = null;
  let loadToken = 0;

  async function refresh() {
    const token = ++loadToken;
    oldestDate = null;
    refs.list.innerHTML = '';
    setNotice(refs.error);
    await Promise.all([renderHabitGrid(token), loadPage(true, token)]);
  }

  async function renderHabitGrid(token) {
    const habits = session.habits?.items ?? [];
    refs.habitEmpty.hidden = habits.length > 0;
    refs.habitGrid.innerHTML = '';
    if (!habits.length || !session.repo) return;

    const today = toDateKey();
    const dates = Array.from({ length: GRID_DAYS }, (_, index) => addDays(today, index - (GRID_DAYS - 1)));
    let rows;
    try {
      rows = await session.repo.getDaysInRange(session.userId, dates[0], today);
    } catch (error) {
      if (token === loadToken) refs.habitGrid.innerHTML = `<p class="hint">${esc(friendlyDataError(error))}</p>`;
      return;
    }
    if (token !== loadToken) return;

    const checksByDate = new Map(rows.map((row) => [row.record_date, row.habit_checks ?? {}]));
    const head = `<div class="hg-row hg-head" aria-hidden="true">
      <span></span>${dates.map((date) => (
        `<span class="hg-day ${date === today ? 'is-today' : ''}" title="${esc(formatMediumDate(date))}">${parseDateKey(date).getDate()}</span>`
      )).join('')}
    </div>`;

    const body = habits.map((habit) => {
      const doneCount = dates.filter((date) => checksByDate.get(date)?.[habit.id]).length;
      const cells = dates.map((date) => {
        const done = Boolean(checksByDate.get(date)?.[habit.id]);
        const label = `${habit.name}, ${formatMediumDate(date)}: ${done ? 'done' : 'not done'}`;
        return `<span class="hg-cell ${done ? 'is-done' : ''}" role="img" aria-label="${esc(label)}">${done ? icon('check') : ''}</span>`;
      }).join('');
      return `<div class="hg-row">
        <span class="hg-name" title="${esc(habit.name)}">${esc(habit.name)} <span class="hg-count">${doneCount}/${GRID_DAYS}</span></span>
        ${cells}
      </div>`;
    }).join('');

    refs.habitGrid.innerHTML = `<div class="hg">${head}${body}</div>`;
  }

  function entryHtml(day) {
    const habitIds = session.habits?.items.map((habit) => habit.id) ?? [];
    const stats = computeStats(day, habitIds);
    const completed = day.tasks.filter((task) => task.done).map((task) => task.text);
    const mood = MOODS.find((item) => item.value === day.mood);
    const note = JOURNAL_KEYS.map((key) => day.journal[key]?.trim()).find(Boolean) ?? '';
    const shortNote = note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT - 3)}...` : note;
    const meta = [
      `${stats.tasksDone} of ${stats.tasksTotal} tasks`,
      `${stats.habitsDone} of ${stats.habitsTotal} habits`,
      mood ? `Mood: ${mood.label}` : null,
    ].filter(Boolean).join(' · ');
    const shownCompleted = completed.slice(0, 4).join(', ');
    const extra = completed.length > 4 ? ` and ${completed.length - 4} more` : '';

    return `<article class="history-entry">
      <div class="history-head">
        <div>
          <h3>${esc(formatLongDate(day.date))}</h3>
          <p class="history-meta">${esc(meta)}</p>
        </div>
        <button type="button" class="btn btn-secondary btn-small" data-open-date="${day.date}">Open day</button>
      </div>
      ${completed.length ? `<p class="history-done">Completed: ${esc(shownCompleted)}${esc(extra)}</p>` : ''}
      ${shortNote ? `<p class="history-note">${esc(shortNote)}</p>` : ''}
    </article>`;
  }

  async function loadPage(reset, token) {
    refs.more.hidden = true;
    let rows;
    try {
      rows = await session.repo.getRecentDays(session.userId, reset ? null : oldestDate, PAGE_SIZE);
    } catch (error) {
      if (token === loadToken) setNotice(refs.error, friendlyDataError(error), 'error');
      return;
    }
    if (token !== loadToken) return;

    if (rows.length) oldestDate = rows[rows.length - 1].record_date;
    const entries = rows.map(rowToDay).filter(hasDayContent);
    refs.list.insertAdjacentHTML('beforeend', entries.map(entryHtml).join(''));
    refs.empty.hidden = refs.list.children.length > 0;
    refs.more.hidden = rows.length < PAGE_SIZE;
  }

  function init() {
    refs.todayButton.addEventListener('click', onToday);
    refs.more.addEventListener('click', () => loadPage(false, loadToken));
    refs.list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-open-date]');
      if (button) onPickDate(button.dataset.openDate);
    });
  }

  return { init, refresh };
}
