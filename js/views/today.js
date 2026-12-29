// The Today view: daily overview, tasks, schedule, habits, and journal.
// All persistence goes through session.controller (days) and session.habits (habit definitions).

import {
  LIMITS, MOODS, PRIORITY_LABELS, PRIORITY_RANK, DEFAULT_CATEGORIES, HABIT_SUGGESTIONS,
  validateTask, validateActivity, validateHabitName, computeStats, findScheduleOverlaps,
  affirmationFor, makeId, friendlyDataError,
} from '../lib/logic.js';
import { toDateKey, addDays, formatLongDate, formatClock, formatTimeOfDay, greetingFor } from '../lib/dates.js';
import { $, escapeHtml as esc, icon, setNotice, setBusy, toast } from '../ui.js';

const RING_LENGTH = 2 * Math.PI * 52;
const SAVE_LABELS = { idle: '', pending: 'Unsaved changes', saving: 'Saving…', saved: 'All changes saved' };
const JOURNAL_KEYS = ['gratitude', 'accomplished', 'improve', 'feeling'];
const AUTOSAVE_DELAY_MS = 1200;

export function createTodayView({ session, openDate }) {
  const refs = {
    content: $('#today-content'),
    unavailable: $('#today-unavailable'),
    retryLoad: $('#retry-load'),
    greeting: $('#today-greeting'),
    date: $('#today-date'),
    prevDay: $('#prev-day'),
    datePicker: $('#date-picker'),
    nextDay: $('#next-day'),
    jumpToday: $('#jump-today'),
    saveStatus: $('#save-status'),
    saveText: $('#save-text'),
    retrySave: $('#retry-save'),
    ringValue: $('#ring-value'),
    progressValue: $('#progress-value'),
    progressHint: $('#progress-hint'),
    statTasks: $('#stat-tasks'),
    statRemaining: $('#stat-remaining'),
    statHabits: $('#stat-habits'),
    affirmation: $('#affirmation'),
    taskFilters: $('#task-filters'),
    taskForm: $('#task-form'),
    taskInput: $('#task-input'),
    taskPriority: $('#task-priority'),
    taskCategory: $('#task-category'),
    categoryOptions: $('#category-options'),
    taskError: $('#task-error'),
    taskList: $('#task-list'),
    activityForm: $('#activity-form'),
    activityTitle: $('#activity-title'),
    activityStart: $('#activity-start'),
    activityEnd: $('#activity-end'),
    activityError: $('#activity-error'),
    activityList: $('#activity-list'),
    habitForm: $('#habit-form'),
    habitInput: $('#habit-input'),
    habitSubmit: $('#habit-submit'),
    habitError: $('#habit-error'),
    habitList: $('#habit-list'),
    habitSuggestions: $('#habit-suggestions'),
    moodGroup: $('#mood-group'),
    journal: {
      gratitude: $('#journal-gratitude'),
      accomplished: $('#journal-accomplished'),
      improve: $('#journal-improve'),
      feeling: $('#journal-feeling'),
    },
    journalSave: $('#journal-save'),
    journalMessage: $('#journal-message'),
    dialog: $('#edit-dialog'),
    editForm: $('#edit-form'),
    editTitle: $('#edit-title'),
    editFields: $('#edit-fields'),
    editError: $('#edit-error'),
    editDelete: $('#edit-delete'),
  };

  let filter = 'all';
  let failedDate = null;
  let journalTimer = null;
  let editing = null;      // { kind, id } while the edit dialog is open
  let focusSelector = null; // element to re-focus after a re-render

  const day = () => session.controller?.day ?? null;
  const habits = () => session.habits?.items ?? [];

  function restoreFocus() {
    if (!focusSelector) return;
    refs.content.querySelector(focusSelector)?.focus();
    focusSelector = null;
  }

  function render() {
    const current = day();
    if (!current) {
      refs.content.hidden = true;
      return;
    }
    refs.unavailable.hidden = true;
    refs.content.hidden = false;

    const today = toDateKey();
    refs.date.textContent = formatLongDate(current.date);
    refs.greeting.textContent = current.date === today
      ? greetingFor(new Date().getHours())
      : (current.date < today ? 'Looking back' : 'Planning ahead');
    refs.datePicker.value = current.date;
    refs.affirmation.textContent = affirmationFor(current.date);

    renderOverview();
    renderTasks();
    renderActivities();
    renderHabits();
    renderJournal();
    renderStatus(session.controller.status);
  }

  function showUnavailable(date) {
    failedDate = date;
    refs.content.hidden = true;
    refs.unavailable.hidden = false;
  }

  function renderOverview() {
    const stats = computeStats(day() ?? { tasks: [], habitChecks: {} }, habits().map((habit) => habit.id));
    refs.progressValue.textContent = stats.progress === null ? '0%' : `${stats.progress}%`;
    refs.ringValue.setAttribute('stroke-dasharray', String(RING_LENGTH));
    refs.ringValue.setAttribute(
      'stroke-dashoffset',
      String(RING_LENGTH * (1 - (stats.progress ?? 0) / 100)),
    );
    refs.statTasks.textContent = `${stats.tasksDone} of ${stats.tasksTotal}`;
    refs.statRemaining.textContent = String(stats.tasksRemaining);
    refs.statHabits.textContent = `${stats.habitsDone} of ${stats.habitsTotal}`;
    refs.progressHint.textContent = stats.progress === null
      ? 'Add a task or habit to start tracking progress.'
      : `${stats.tasksDone + stats.habitsDone} of ${stats.tasksTotal + stats.habitsTotal} items complete. Tasks and habits count equally.`;
  }

  function renderStatus(status) {
    let text = SAVE_LABELS[status.state] ?? '';
    if (status.state === 'saved' && status.savedAt) text = `Saved at ${formatTimeOfDay(status.savedAt)}`;
    if (status.state === 'error' || status.state === 'conflict') text = status.message;
    refs.saveText.textContent = text;
    refs.saveStatus.dataset.state = status.state;
    refs.retrySave.hidden = status.state !== 'error';
  }

  // Tasks ---------------------------------------------------------------

  function groupedTasks(tasks) {
    const visible = tasks.filter((task) => {
      if (filter === 'open') return !task.done;
      if (filter === 'done') return task.done;
      return true;
    });
    const sorted = visible.slice().sort((a, b) => (
      Number(a.done) - Number(b.done) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    ));
    const groups = new Map();
    sorted.forEach((task) => {
      if (!groups.has(task.category)) groups.set(task.category, []);
      groups.get(task.category).push(task);
    });
    return groups;
  }

  function taskItemHtml(task) {
    const label = esc(task.text);
    return `<li class="task ${task.done ? 'is-done' : ''}">
      <label class="task-main">
        <input type="checkbox" data-action="toggle-task" data-id="${esc(task.id)}" ${task.done ? 'checked' : ''}>
        <span class="task-text">${label}</span>
      </label>
      <span class="tag tag-${task.priority}">${PRIORITY_LABELS[task.priority]}</span>
      <button type="button" class="icon-btn" data-action="edit-task" data-id="${esc(task.id)}" aria-label="Edit task: ${label}">${icon('edit')}</button>
      <button type="button" class="icon-btn danger" data-action="delete-task" data-id="${esc(task.id)}" aria-label="Delete task: ${label}">${icon('trash')}</button>
    </li>`;
  }

  function paintTasks() {
    const tasks = day()?.tasks ?? [];
    refs.taskFilters.querySelectorAll('[data-filter]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
    });
    const categories = new Set([...DEFAULT_CATEGORIES, ...tasks.map((task) => task.category)]);
    refs.categoryOptions.innerHTML = [...categories].map((name) => `<option value="${esc(name)}"></option>`).join('');

    if (!tasks.length) {
      refs.taskList.innerHTML = '<p class="empty">No tasks yet. Add one small thing to start the day.</p>';
      return;
    }
    const groups = groupedTasks(tasks);
    if (!groups.size) {
      refs.taskList.innerHTML = `<p class="empty">${filter === 'done' ? 'Nothing completed yet.' : 'Everything on the list is done.'}</p>`;
      return;
    }
    refs.taskList.innerHTML = [...groups].map(([category, items]) => `
      <section class="task-group">
        <h3 class="group-title"><span>${esc(category)}</span><span>${items.filter((task) => !task.done).length} open</span></h3>
        <ul class="task-items">${items.map(taskItemHtml).join('')}</ul>
      </section>`).join('');
  }

  function renderTasks() {
    paintTasks();
    restoreFocus();
  }

  function addTask(event) {
    event.preventDefault();
    if (!day()) return;
    const check = validateTask({
      text: refs.taskInput.value,
      priority: refs.taskPriority.value,
      category: refs.taskCategory.value,
    });
    if (!check.ok) return setNotice(refs.taskError, check.error, 'error');
    if (day().tasks.length >= LIMITS.tasks) {
      return setNotice(refs.taskError, `A day can hold up to ${LIMITS.tasks} tasks.`, 'error');
    }
    setNotice(refs.taskError);
    session.controller.mutate((current) => {
      current.tasks.push({
        id: makeId(),
        text: check.value.text,
        done: false,
        priority: check.value.priority,
        category: check.value.category,
        createdAt: new Date().toISOString(),
      });
    });
    refs.taskInput.value = '';
    renderTasks();
    renderOverview();
    refs.taskInput.focus();
  }

  function toggleTask(id, done) {
    session.controller.mutate((current) => {
      const task = current.tasks.find((item) => item.id === id);
      if (task) task.done = done;
    });
    focusSelector = `[data-action="toggle-task"][data-id="${id}"]`;
    renderTasks();
    renderOverview();
  }

  function deleteTask(id) {
    const task = day()?.tasks.find((item) => item.id === id);
    if (!task || !window.confirm(`Delete "${task.text}"?`)) return false;
    session.controller.mutate((current) => {
      current.tasks = current.tasks.filter((item) => item.id !== id);
    });
    renderTasks();
    renderOverview();
    return true;
  }

  // Schedule ------------------------------------------------------------

  function renderActivities() {
    const schedule = day()?.schedule ?? [];
    if (!schedule.length) {
      refs.activityList.innerHTML = '<li class="empty">No activities planned. Add the first block of your day above.</li>';
      return;
    }
    const overlaps = findScheduleOverlaps(schedule);
    const sorted = schedule.slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    refs.activityList.innerHTML = sorted.map((item) => {
      const isOverlap = overlaps.has(item.id);
      const title = esc(item.title);
      return `<li class="slot ${isOverlap ? 'is-overlap' : ''}">
        <time class="slot-time" datetime="${esc(item.start)}">${formatClock(item.start)} to ${formatClock(item.end)}</time>
        <div class="slot-body">
          <span class="slot-title">${title}</span>
          ${isOverlap ? '<span class="tag tag-warn">Overlaps</span>' : ''}
        </div>
        <div class="slot-actions">
          <button type="button" class="icon-btn" data-action="edit-activity" data-id="${esc(item.id)}" aria-label="Edit activity: ${title}">${icon('edit')}</button>
          <button type="button" class="icon-btn danger" data-action="delete-activity" data-id="${esc(item.id)}" aria-label="Delete activity: ${title}">${icon('trash')}</button>
        </div>
      </li>`;
    }).join('');
  }

  function addActivity(event) {
    event.preventDefault();
    if (!day()) return;
    const check = validateActivity({
      title: refs.activityTitle.value,
      start: refs.activityStart.value,
      end: refs.activityEnd.value,
    });
    if (!check.ok) return setNotice(refs.activityError, check.error, 'error');
    if (day().schedule.length >= LIMITS.activities) {
      return setNotice(refs.activityError, `A day can hold up to ${LIMITS.activities} activities.`, 'error');
    }
    setNotice(refs.activityError);
    session.controller.mutate((current) => {
      current.schedule.push({ id: makeId(), ...check.value });
    });
    refs.activityTitle.value = '';
    renderActivities();
    refs.activityTitle.focus();
  }

  function deleteActivity(id) {
    const item = day()?.schedule.find((entry) => entry.id === id);
    if (!item || !window.confirm(`Remove "${item.title}" from the schedule?`)) return false;
    session.controller.mutate((current) => {
      current.schedule = current.schedule.filter((entry) => entry.id !== id);
    });
    renderActivities();
    return true;
  }

  // Habits --------------------------------------------------------------

  function paintHabits() {
    const list = habits();
    const checks = day()?.habitChecks ?? {};
    refs.habitSuggestions.hidden = list.length > 0;
    refs.habitSuggestions.innerHTML = list.length ? '' : `
      <p class="hint">Start with one of these, or write your own below.</p>
      <div class="chips">${HABIT_SUGGESTIONS.map((name) => (
        `<button type="button" class="chip" data-action="add-suggestion" data-name="${esc(name)}">${esc(name)}</button>`
      )).join('')}</div>`;

    refs.habitList.innerHTML = list.map((habit) => {
      const done = Boolean(checks[habit.id]);
      const name = esc(habit.name);
      return `<li class="habit ${done ? 'is-done' : ''}">
        <label class="habit-main">
          <input type="checkbox" data-action="toggle-habit" data-id="${esc(habit.id)}" ${done ? 'checked' : ''}>
          <span>${name}</span>
        </label>
        <button type="button" class="icon-btn" data-action="edit-habit" data-id="${esc(habit.id)}" aria-label="Edit habit: ${name}">${icon('edit')}</button>
        <button type="button" class="icon-btn danger" data-action="delete-habit" data-id="${esc(habit.id)}" aria-label="Delete habit: ${name}">${icon('trash')}</button>
      </li>`;
    }).join('');
  }

  function renderHabits() {
    paintHabits();
    restoreFocus();
  }

  async function createHabit(rawName) {
    const check = validateHabitName(rawName);
    if (!check.ok) return setNotice(refs.habitError, check.error, 'error');
    if (habits().length >= LIMITS.habits) {
      return setNotice(refs.habitError, `You can track up to ${LIMITS.habits} habits.`, 'error');
    }
    if (habits().some((habit) => habit.name.toLowerCase() === check.value.toLowerCase())) {
      return setNotice(refs.habitError, 'You already track a habit with that name.', 'error');
    }
    setNotice(refs.habitError);
    setBusy(refs.habitSubmit, true);
    try {
      await session.habits.add(check.value);
      refs.habitInput.value = '';
      renderHabits();
      renderOverview();
    } catch (error) {
      setNotice(refs.habitError, friendlyDataError(error), 'error');
    } finally {
      setBusy(refs.habitSubmit, false);
    }
  }

  function toggleHabit(id, done) {
    session.controller.mutate((current) => {
      if (done) current.habitChecks[id] = true;
      else delete current.habitChecks[id];
    });
    focusSelector = `[data-action="toggle-habit"][data-id="${id}"]`;
    renderHabits();
    renderOverview();
  }

  async function deleteHabit(id) {
    const habit = habits().find((item) => item.id === id);
    if (!habit || !window.confirm(`Remove "${habit.name}" from your habits? Its check-ins will no longer appear in your history.`)) {
      return false;
    }
    try {
      await session.habits.remove(id);
    } catch (error) {
      toast(friendlyDataError(error), 'error');
      return false;
    }
    if (day()?.habitChecks[id]) {
      session.controller.mutate((current) => { delete current.habitChecks[id]; });
    }
    renderHabits();
    renderOverview();
    return true;
  }

  // Journal and mood ----------------------------------------------------

  function buildMoodOptions() {
    refs.moodGroup.innerHTML = MOODS.map((mood) => `
      <div class="mood-option">
        <input type="radio" id="mood-${mood.value}" name="mood" value="${mood.value}">
        <label for="mood-${mood.value}">${esc(mood.label)}</label>
      </div>`).join('');
  }

  function renderJournal() {
    const current = day();
    if (!current) return;
    JOURNAL_KEYS.forEach((key) => { refs.journal[key].value = current.journal[key] ?? ''; });
    refs.moodGroup.querySelectorAll('input[name="mood"]').forEach((input) => {
      input.checked = Number(input.value) === current.mood;
    });
    setNotice(refs.journalMessage);
  }

  function scheduleJournalSave() {
    clearTimeout(journalTimer);
    journalTimer = setTimeout(() => saveJournal(false), AUTOSAVE_DELAY_MS);
  }

  async function saveJournal(manual) {
    clearTimeout(journalTimer);
    journalTimer = null;
    if (!day()) return;
    await session.controller.persist();
    if (!manual) return;
    const { state } = session.controller.status;
    if (state === 'saved') setNotice(refs.journalMessage, 'Reflection saved to your account.', 'success');
    else if (state === 'error') setNotice(refs.journalMessage, 'Not saved yet. Use Retry in the status line above.', 'error');
  }

  // Saves journal text that is still waiting for its autosave timer. Used before leaving the day.
  async function flushPending() {
    if (journalTimer) await saveJournal(false);
  }

  function setMood(value) {
    session.controller.mutate((current) => { current.mood = value; });
  }

  // Edit dialog ---------------------------------------------------------

  function findItem(kind, id) {
    if (kind === 'habit') return habits().find((habit) => habit.id === id);
    const list = kind === 'task' ? day()?.tasks : day()?.schedule;
    return list?.find((item) => item.id === id);
  }

  function fieldsFor(kind, item) {
    if (kind === 'task') {
      const priorities = ['high', 'medium', 'low'].map((value) => (
        `<option value="${value}" ${value === item.priority ? 'selected' : ''}>${PRIORITY_LABELS[value]}</option>`
      )).join('');
      return `
        <label class="field"><span>Task</span><input name="text" maxlength="${LIMITS.text}" required value="${esc(item.text)}"></label>
        <div class="field-row">
          <label class="field"><span>Priority</span><select name="priority">${priorities}</select></label>
          <label class="field"><span>Category</span><input name="category" list="category-options" maxlength="${LIMITS.category}" value="${esc(item.category)}"></label>
        </div>`;
    }
    if (kind === 'activity') {
      return `
        <label class="field"><span>Activity</span><input name="title" maxlength="${LIMITS.title}" required value="${esc(item.title)}"></label>
        <div class="field-row">
          <label class="field"><span>Start</span><input name="start" type="time" required value="${esc(item.start)}"></label>
          <label class="field"><span>End</span><input name="end" type="time" required value="${esc(item.end)}"></label>
        </div>`;
    }
    return `<label class="field"><span>Habit</span><input name="name" maxlength="${LIMITS.name}" required value="${esc(item.name)}"></label>`;
  }

  function openEditor(kind, id) {
    const item = findItem(kind, id);
    if (!item) return;
    editing = { kind, id };
    refs.editTitle.textContent = { task: 'Edit task', activity: 'Edit activity', habit: 'Edit habit' }[kind];
    refs.editFields.innerHTML = fieldsFor(kind, item);
    setNotice(refs.editError);
    refs.dialog.showModal();
    refs.editFields.querySelector('input, select')?.focus();
  }

  function closeDialog() {
    refs.dialog.close();
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editing) return;
    const { kind, id } = editing;
    const data = new FormData(refs.editForm);

    if (kind === 'habit') {
      const check = validateHabitName(data.get('name'));
      if (!check.ok) return setNotice(refs.editError, check.error, 'error');
      try {
        await session.habits.rename(id, check.value);
      } catch (error) {
        return setNotice(refs.editError, friendlyDataError(error), 'error');
      }
      renderHabits();
      renderOverview();
      return closeDialog();
    }

    if (kind === 'task') {
      const check = validateTask({
        text: data.get('text'),
        priority: data.get('priority'),
        category: data.get('category'),
      });
      if (!check.ok) return setNotice(refs.editError, check.error, 'error');
      session.controller.mutate((current) => {
        const task = current.tasks.find((item) => item.id === id);
        if (task) Object.assign(task, check.value);
      });
      renderTasks();
      renderOverview();
      return closeDialog();
    }

    const check = validateActivity({
      title: data.get('title'),
      start: data.get('start'),
      end: data.get('end'),
    });
    if (!check.ok) return setNotice(refs.editError, check.error, 'error');
    session.controller.mutate((current) => {
      const item = current.schedule.find((entry) => entry.id === id);
      if (item) Object.assign(item, check.value);
    });
    renderActivities();
    closeDialog();
  }

  async function onDialogClick(event) {
    const button = event.target.closest('button');
    if (!button || !editing) return;
    if (button.dataset.action === 'close-dialog') return closeDialog();
    if (button === refs.editDelete) {
      const { kind, id } = editing;
      let removed = false;
      if (kind === 'task') removed = deleteTask(id);
      else if (kind === 'activity') removed = deleteActivity(id);
      else removed = await deleteHabit(id);
      if (removed) closeDialog();
    }
  }

  // Event wiring --------------------------------------------------------

  function onContentClick(event) {
    const button = event.target.closest('button');
    if (!button || !refs.content.contains(button)) return;
    if (button.dataset.filter) {
      filter = button.dataset.filter;
      renderTasks();
      return;
    }
    const { action, id, name } = button.dataset;
    switch (action) {
      case 'retry-save': session.controller.retry(); break;
      case 'edit-task':
      case 'edit-activity':
      case 'edit-habit': openEditor(action.replace('edit-', ''), id); break;
      case 'delete-task': deleteTask(id); break;
      case 'delete-activity': deleteActivity(id); break;
      case 'delete-habit': deleteHabit(id); break;
      case 'add-suggestion': createHabit(name); break;
      case 'prev-day': openDate(addDays(day().date, -1)); break;
      case 'next-day': openDate(addDays(day().date, 1)); break;
      case 'jump-today': openDate(toDateKey()); break;
      default: break;
    }
  }

  function onContentChange(event) {
    const input = event.target;
    if (input.dataset.action === 'toggle-task') toggleTask(input.dataset.id, input.checked);
    else if (input.dataset.action === 'toggle-habit') toggleHabit(input.dataset.id, input.checked);
    else if (input.name === 'mood') setMood(Number(input.value));
  }

  function onContentInput(event) {
    const key = event.target.dataset.journalKey;
    if (!key || !day()) return;
    const value = event.target.value;
    session.controller.edit((current) => { current.journal[key] = value; });
    setNotice(refs.journalMessage);
    scheduleJournalSave();
  }

  function init() {
    buildMoodOptions();
    refs.content.addEventListener('click', onContentClick);
    refs.content.addEventListener('change', onContentChange);
    refs.content.addEventListener('input', onContentInput);
    refs.content.addEventListener('focusout', (event) => {
      if (event.target.dataset.journalKey && journalTimer) saveJournal(false);
    });
    refs.datePicker.addEventListener('change', (event) => {
      if (event.target.value) openDate(event.target.value);
    });
    refs.taskForm.addEventListener('submit', addTask);
    refs.activityForm.addEventListener('submit', addActivity);
    refs.habitForm.addEventListener('submit', (event) => {
      event.preventDefault();
      createHabit(refs.habitInput.value);
    });
    refs.journalSave.addEventListener('click', () => saveJournal(true));
    refs.retryLoad.addEventListener('click', () => openDate(failedDate ?? toDateKey()));
    refs.editForm.addEventListener('submit', saveEdit);
    refs.dialog.addEventListener('click', onDialogClick);
    refs.dialog.addEventListener('close', () => { editing = null; });
  }

  return { init, render, renderStatus, showUnavailable, flushPending };
}
