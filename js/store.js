// State management for the planner. Two pieces:
//  - createDayController: owns the day being edited, applies changes optimistically,
//    and saves them through a single queue so saves never race each other.
//  - createHabitList: owns the user's habit definitions, which persist across dates.

import { emptyDay, hasDayContent, rowToDay, dayToRow, friendlyDataError } from './lib/logic.js';
import { DataError } from './data.js';

export function createDayController({ repo, userId }) {
  const statusListeners = new Set();
  const reloadListeners = new Set();
  let current = null;   // the day currently on screen
  let loadSeq = 0;      // identifies the newest load request
  let changeSeq = 0;    // increments on every local change
  let savedSeq = 0;     // the changeSeq value that the server has confirmed
  let queue = Promise.resolve();
  let status = { state: 'idle', message: '', savedAt: null };

  function setStatus(state, message = '', savedAt = status.savedAt) {
    status = { state, message, savedAt };
    statusListeners.forEach((listener) => listener(status));
  }

  // Loads a date. If a newer load starts first, this result is discarded,
  // so a slow response can never replace the day the user is looking at.
  async function load(date) {
    const seq = ++loadSeq;
    const row = await repo.getDay(userId, date);
    if (seq !== loadSeq) return current;
    current = row ? rowToDay(row) : emptyDay(date);
    changeSeq = 0;
    savedSeq = 0;
    setStatus(row ? 'saved' : 'idle', '', null);
    return current;
  }

  // Applies a change to the local day without contacting the server.
  function edit(change) {
    if (!current) return;
    change(current);
    changeSeq += 1;
    setStatus('pending', '', status.savedAt);
  }

  function persist() {
    queue = queue.then(saveCurrent);
    return queue;
  }

  function mutate(change) {
    edit(change);
    return persist();
  }

  async function saveCurrent() {
    const target = current;
    if (!target) return;
    const seq = changeSeq;
    if (seq === savedSeq) return;

    if (!target.id && !hasDayContent(target)) {
      // Nothing worth storing yet. An empty day never creates a record.
      savedSeq = seq;
      if (seq === changeSeq) setStatus('idle', '', status.savedAt);
      return;
    }

    setStatus('saving', '', status.savedAt);
    let row;
    try {
      const fields = dayToRow(target);
      row = target.id
        ? await repo.updateDay(target.id, target.updatedAt, fields)
        : await repo.insertDay(userId, target.date, fields);
      if (!row) throw new DataError('conflict', 'The day changed on another device.');
    } catch (error) {
      if (current !== target) return;
      if (error?.code === 'conflict' || error?.code === 'duplicate') {
        await reloadAfterConflict(target.date);
      } else {
        setStatus('error', friendlyDataError(error), status.savedAt);
      }
      return;
    }

    if (current !== target) return;
    target.id = row.id;
    target.updatedAt = row.updated_at;
    savedSeq = seq;
    if (seq === changeSeq) setStatus('saved', '', new Date());
    else setStatus('pending', '', status.savedAt);
  }

  async function reloadAfterConflict(date) {
    try {
      await load(date);
    } catch (error) {
      setStatus('error', friendlyDataError(error), status.savedAt);
      return;
    }
    setStatus(
      'conflict',
      'This day was updated on another device, so the latest version was loaded. Your last change was not saved. Repeat it if needed.',
      null,
    );
    reloadListeners.forEach((listener) => listener(current));
  }

  function hasUnsaved() {
    return Boolean(current) && changeSeq !== savedSeq;
  }

  // Waits for queued saves. Resolves true when everything on screen is saved.
  async function flush() {
    await queue;
    return !hasUnsaved();
  }

  return {
    load,
    edit,
    mutate,
    persist,
    retry: persist,
    flush,
    hasUnsaved,
    get day() { return current; },
    get status() { return status; },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    onReload(listener) {
      reloadListeners.add(listener);
      return () => reloadListeners.delete(listener);
    },
  };
}

export function createHabitList({ repo, userId }) {
  let items = [];
  return {
    get items() { return items; },
    async load() {
      items = await repo.listHabits(userId);
      return items;
    },
    async add(name) {
      const nextOrder = items.length ? Math.max(...items.map((habit) => habit.sort_order)) + 1 : 0;
      const row = await repo.createHabit(userId, name, nextOrder);
      items = [...items, row];
      return row;
    },
    async rename(id, name) {
      const row = await repo.renameHabit(id, name);
      items = items.map((habit) => (habit.id === id ? row : habit));
      return row;
    },
    async remove(id) {
      await repo.deleteHabit(id);
      items = items.filter((habit) => habit.id !== id);
    },
  };
}
