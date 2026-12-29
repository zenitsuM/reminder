// App bootstrap: connects to Supabase, reacts to auth state, and switches screens.

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { createRepository } from './data.js';
import { createDayController, createHabitList } from './store.js';
import { createAuthScreen, wireRecovery } from './auth.js';
import { createTodayView } from './views/today.js';
import { createCalendarView } from './views/calendar.js';
import { createHistoryView } from './views/history.js';
import { toDateKey, isDateKey } from './lib/dates.js';
import { friendlyDataError } from './lib/logic.js';
import { $, setNotice, toast } from './ui.js';

const SUPABASE_MODULE_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const refs = {
  screens: {
    loading: $('#screen-loading'),
    auth: $('#screen-auth'),
    recovery: $('#screen-recovery'),
    app: $('#screen-app'),
  },
  views: {
    today: $('#view-today'),
    calendar: $('#view-calendar'),
    history: $('#view-history'),
  },
  navButtons: [...document.querySelectorAll('[data-view]')],
  accountEmail: $('#account-email'),
  signOut: $('#sign-out'),
  authMessage: $('#auth-message'),
};

// Shared session state. Views read from this object, so they are created once and reused.
const session = {
  client: null,
  user: null,
  userId: null,
  repo: null,
  controller: null,
  habits: null,
  selectedDate: toDateKey(),
};

let recoveryMode = false;
let intentionalSignOut = false;
let linkNotice = '';
let todayView;
let calendarView;
let historyView;
let authScreen;

function showScreen(name) {
  Object.entries(refs.screens).forEach(([key, element]) => { element.hidden = key !== name; });
}

function showAuth(message = '', tone = 'info') {
  showScreen('auth');
  setNotice(refs.authMessage, message, tone);
}

function setView(name) {
  Object.entries(refs.views).forEach(([key, element]) => { element.hidden = key !== name; });
  refs.navButtons.forEach((button) => {
    if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (name === 'calendar') calendarView.refresh();
  if (name === 'history') historyView.refresh();
}

function isConfigured() {
  return /^https:\/\/.+/.test(SUPABASE_URL) && SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_');
}

// Asks before leaving a day that still has unsaved changes.
async function canLeaveDay() {
  if (!session.controller) return true;
  await todayView.flushPending();
  if (await session.controller.flush()) return true;
  return window.confirm('Some changes on this day have not saved yet. Leave anyway? Unsaved changes will be lost.');
}

async function openDate(date) {
  if (!isDateKey(date) || !session.controller) return;
  if (!(await canLeaveDay())) return;
  try {
    await session.controller.load(date);
  } catch (error) {
    todayView.showUnavailable(date);
    setView('today');
    toast(friendlyDataError(error), 'error');
    return;
  }
  session.selectedDate = date;
  todayView.render();
  setView('today');
}

async function enterApp(user) {
  recoveryMode = false;
  session.user = user;
  session.userId = user.id;
  session.repo = createRepository(session.client);
  session.habits = createHabitList({ repo: session.repo, userId: user.id });
  session.controller = createDayController({ repo: session.repo, userId: user.id });
  session.selectedDate = toDateKey();
  session.controller.onStatus((status) => todayView.renderStatus(status));
  session.controller.onReload(() => todayView.render());

  refs.accountEmail.textContent = user.email ?? '';
  showScreen('app');
  setView('today');

  try {
    await session.habits.load();
  } catch (error) {
    toast(friendlyDataError(error), 'error');
  }
  try {
    await session.controller.load(session.selectedDate);
    todayView.render();
  } catch (error) {
    todayView.showUnavailable(session.selectedDate);
    toast(friendlyDataError(error), 'error');
  }
}

function leaveSession() {
  const wasSignedIn = Boolean(session.user);
  const hadUnsaved = session.controller?.hasUnsaved() ?? false;
  const wasIntentional = intentionalSignOut;
  intentionalSignOut = false;
  session.user = null;
  session.userId = null;
  session.controller = null;
  session.habits = null;
  session.repo = null;
  recoveryMode = false;

  if (wasSignedIn && !wasIntentional) {
    showAuth(
      hadUnsaved
        ? 'Your session ended before your latest changes were saved. Sign in again to continue.'
        : 'Your session ended. Sign in again to continue.',
      'info',
    );
  } else {
    showAuth(linkNotice, linkNotice ? 'error' : 'info');
  }
  linkNotice = '';
}

function handleAuthEvent(event, authSession) {
  if (event === 'PASSWORD_RECOVERY') {
    recoveryMode = true;
    showScreen('recovery');
    return;
  }
  if (event === 'SIGNED_OUT') {
    leaveSession();
    return;
  }
  if (recoveryMode) return; // stay on the new-password form until it is saved

  if (authSession?.user) {
    if (session.userId !== authSession.user.id) enterApp(authSession.user);
    return;
  }
  if (!session.user) showAuth(linkNotice, linkNotice ? 'error' : 'info');
  linkNotice = '';
}

async function finishRecovery() {
  recoveryMode = false;
  // Remove the recovery token from the address bar once it has been used.
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  const { data } = await session.client.auth.getSession();
  if (data.session?.user) enterApp(data.session.user);
  else showAuth('Your reset link has expired. Request a new one.', 'error');
}

async function signOut() {
  if (!session.client) return;
  if (!(await canLeaveDay())) return;
  intentionalSignOut = true;
  const { error } = await session.client.auth.signOut();
  if (error) {
    intentionalSignOut = false;
    toast('Could not reach the server to sign out. Check your connection and try again.', 'error');
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

async function boot() {
  authScreen = createAuthScreen({
    getClient: () => session.client,
    refs: {
      tablist: $('#auth-tabs'),
      tabs: [...document.querySelectorAll('#auth-tabs [data-auth-mode]')],
      title: $('#auth-title'),
      lead: $('#auth-lead'),
      form: $('#auth-form'),
      email: $('#auth-email'),
      passwordField: $('#auth-password-field'),
      password: $('#auth-password'),
      passwordHint: $('#auth-password-hint'),
      submit: $('#auth-submit'),
      switchButton: $('#auth-switch'),
      message: $('#auth-message'),
    },
  });
  authScreen.init();

  wireRecovery({
    getClient: () => session.client,
    onDone: finishRecovery,
    refs: {
      form: $('#recovery-form'),
      password: $('#recovery-password'),
      confirm: $('#recovery-confirm'),
      submit: $('#recovery-submit'),
      message: $('#recovery-message'),
    },
  });

  todayView = createTodayView({ session, openDate });
  todayView.init();
  calendarView = createCalendarView({ session, onPickDate: openDate });
  calendarView.init();
  historyView = createHistoryView({
    session,
    onPickDate: openDate,
    onToday: () => openDate(toDateKey()),
  });
  historyView.init();

  refs.navButtons.forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  refs.signOut.addEventListener('click', signOut);
  window.addEventListener('online', () => {
    if (session.controller?.status.state === 'error') session.controller.retry();
  });
  window.addEventListener('beforeunload', (event) => {
    if (session.controller?.hasUnsaved()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  registerServiceWorker();
  showScreen('loading');

  if (!isConfigured()) {
    showAuth('DayBloom is not configured yet. Add your Supabase project URL and publishable key in js/config.js.', 'error');
    return;
  }

  // Supabase sends expired or invalid reset links back with error details in the URL hash.
  if (window.location.hash.includes('error_code=otp_expired') || window.location.hash.includes('error=')) {
    linkNotice = 'That link is no longer valid. Request a new password reset email.';
  }

  let createClient;
  try {
    ({ createClient } = await import(SUPABASE_MODULE_URL));
  } catch {
    showAuth('The sign-in library could not load. Check your connection, then refresh the page.', 'error');
    return;
  }

  try {
    session.client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  } catch {
    showAuth('The Supabase address in js/config.js is not valid.', 'error');
    return;
  }

  // Supabase calls this listener while it is still initialising. Deferring the work
  // avoids a known deadlock when data requests run inside the listener.
  session.client.auth.onAuthStateChange((event, authSession) => {
    setTimeout(() => handleAuthEvent(event, authSession), 0);
  });
}

boot();
