// Sign in, account creation, password reset, and the new-password screen.
// Auth state changes are handled in main.js. These handlers only start the actions.

import { validateEmail, validatePassword, friendlyAuthError } from './lib/logic.js';
import { setBusy, setNotice } from './ui.js';

const COPY = {
  signin: {
    title: 'Welcome back',
    lead: 'Sign in to open your planner.',
    submit: 'Sign in',
    showPassword: true,
    autocomplete: 'current-password',
  },
  signup: {
    title: 'Create your account',
    lead: 'Your records stay private to your account and sync across your devices.',
    submit: 'Create account',
    showPassword: true,
    autocomplete: 'new-password',
  },
  forgot: {
    title: 'Reset your password',
    lead: 'Enter the email you registered with. We will send a link to choose a new password.',
    submit: 'Send reset link',
    showPassword: false,
    autocomplete: 'off',
  },
};

export function createAuthScreen({ refs, getClient }) {
  let mode = 'signin';

  function setMode(next) {
    mode = next;
    const copy = COPY[next];
    refs.title.textContent = copy.title;
    refs.lead.textContent = copy.lead;
    refs.submit.textContent = copy.submit;
    refs.passwordField.hidden = !copy.showPassword;
    refs.password.required = copy.showPassword;
    refs.password.autocomplete = copy.autocomplete;
    refs.passwordHint.hidden = next !== 'signup';
    refs.tablist.hidden = next === 'forgot';
    refs.tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.authMode === next)));
    refs.switchButton.textContent = next === 'forgot' ? 'Back to sign in' : 'Forgot password?';
    refs.switchButton.dataset.target = next === 'forgot' ? 'signin' : 'forgot';
    setNotice(refs.message);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const client = getClient();
    if (!client) {
      setNotice(refs.message, 'Sign-in is still loading. Refresh the page if this continues.', 'error');
      return;
    }

    const emailCheck = validateEmail(refs.email.value);
    if (!emailCheck.ok) return setNotice(refs.message, emailCheck.error, 'error');
    const email = emailCheck.value;
    const password = refs.password.value;

    if (mode !== 'forgot') {
      if (!password) return setNotice(refs.message, 'Enter your password.', 'error');
      if (mode === 'signup') {
        const passwordCheck = validatePassword(password);
        if (!passwordCheck.ok) return setNotice(refs.message, passwordCheck.error, 'error');
      }
    }

    setBusy(refs.submit, true);
    setNotice(refs.message);
    try {
      if (mode === 'forgot') {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        setNotice(refs.message, 'If an account exists for that email, a reset link is on its way. Check your inbox and spam folder.', 'success');
      } else if (mode === 'signup') {
        const { data, error } = await client.auth.signUp({ email, password });
        if (error) throw error;
        // When a session is returned, the auth listener opens the planner automatically.
        if (!data.session) {
          setNotice(refs.message, 'Account created. Check your email for a confirmation link, then sign in.', 'success');
        }
      } else {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (error) {
      setNotice(refs.message, friendlyAuthError(error), 'error');
    } finally {
      setBusy(refs.submit, false);
    }
  }

  function init() {
    refs.tabs.forEach((tab) => tab.addEventListener('click', () => setMode(tab.dataset.authMode)));
    refs.switchButton.addEventListener('click', () => setMode(refs.switchButton.dataset.target));
    refs.form.addEventListener('submit', handleSubmit);
    setMode('signin');
  }

  return { init };
}

export function wireRecovery({ refs, getClient, onDone }) {
  refs.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const check = validatePassword(refs.password.value);
    if (!check.ok) return setNotice(refs.message, check.error, 'error');
    if (refs.password.value !== refs.confirm.value) {
      return setNotice(refs.message, 'The two passwords do not match.', 'error');
    }
    const client = getClient();
    if (!client) return setNotice(refs.message, 'Sign-in is still loading. Refresh and try again.', 'error');

    setBusy(refs.submit, true);
    try {
      const { error } = await client.auth.updateUser({ password: refs.password.value });
      if (error) throw error;
      setNotice(refs.message, 'Password updated. Opening your planner.', 'success');
      onDone();
    } catch (error) {
      setNotice(refs.message, friendlyAuthError(error), 'error');
    } finally {
      setBusy(refs.submit, false);
    }
  });
}
