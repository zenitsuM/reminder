# DayBloom

A daily planner for tasks, a timed schedule, habit tracking, a journal, and a monthly calendar. Every record is saved to your Supabase account, so the same data is available on your Windows desktop and your Android phone.

## Features

- **Accounts:** sign up, sign in, sign out, and password reset by email. Sessions persist across refreshes and browser restarts. Expired sessions return you to the sign-in screen with an explanation.
- **Today:** a progress ring (tasks and habits count equally), remaining-task count, greeting, and a daily affirmation.
- **To-do list:** add, edit, complete, and delete tasks. Each task has a priority (High, Medium, Low) and a category. Filter by All, Open, or Done.
- **Schedule:** timed activities with start and end times, sorted by time. Overlapping blocks are flagged.
- **Habits:** habit definitions persist across every date. Check each one off per day. The History view shows the last 14 days.
- **Journal:** four prompts, a mood scale, explicit Save plus autosave after you pause typing.
- **Calendar:** monthly grid with saved-record dots, per-day progress meters, and a month summary. Select any date to open it.
- **History:** saved days with completed tasks, mood, and a reflection preview. Open any day, or return to today.
- **Save safety:** a visible save status (Unsaved, Saving, Saved at time, or an error with Retry). Changes made on another device are detected. The latest version is loaded and your conflicting edit is not written over it.
- **Installable:** web app manifest, icons, and a service worker that caches the app shell for offline launch. Records still need a connection.

## Project structure

```
index.html            App shell (all screens and views)
privacy.html          Privacy policy (draft, see below)
terms.html            Terms of use (draft, see below)
css/styles.css        Design tokens and components
js/main.js            Bootstrap, auth state, screen switching
js/auth.js            Sign in, sign up, reset, and new-password forms
js/store.js           Day controller (optimistic edits, save queue, conflict handling)
js/data.js            Supabase queries with Row Level Security
js/config.js          Supabase URL and publishable key
js/views/             Today, Calendar, and History views
js/lib/               Pure logic: dates, validation, progress, messages
sw.js                 Service worker (app shell only, never data)
manifest.webmanifest  Install metadata
assets/               Icons, favicon, social preview image
supabase/schema.sql   Tables, triggers, and RLS policies
scripts/build-config.mjs  Writes js/config.js from Netlify environment variables
netlify.toml          Build command, security headers, and cache rules
tests/                Unit, store, DOM, and static checks
```

## 1. Set up Supabase

1. In your Supabase project, open **SQL Editor**, paste the entire contents of `supabase/schema.sql`, and run it. It is safe to run again.
2. Confirm Row Level Security: **Table Editor**, open `daily_records` and `habits`. Each should show RLS enabled.
3. **Authentication > URL Configuration:**
   - Set **Site URL** to your live address, for example `https://your-site.netlify.app`.
   - Add the same address under **Redirect URLs**. Password reset emails return users to this address.
4. **Authentication > Providers > Email:** choose whether new accounts must confirm their email.
   - If confirmation is **off**, sign-up signs the user in immediately.
   - If it is **on**, the app tells the user to check their inbox.
   The app works in either mode.

## 2. Configure the app

The file `js/config.js` contains your project URL and **publishable** key. The publishable key is designed for browsers. Security comes from the RLS policies in the schema, not from hiding this key.

Never add a `service_role` key or an `sb_secret_` key to this project. The build script refuses to build if it detects one.

On Netlify you can instead set these environment variables, and the build will generate `js/config.js` from them:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | `https://<your-project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Your publishable key |

## 3. Run it locally

Modules need to be served over HTTP, not opened from the file system:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## 4. Run the tests

```bash
npm install
npm test
```

The suite contains 52 tests:

- `logic.test.mjs`: dates, progress, schedule overlaps, validation, error messages, and data mapping.
- `store.test.mjs`: saving, date switching, stale responses, offline retry, conflicts, and coalesced saves.
- `data.test.mjs`: Supabase error mapping and optimistic-concurrency behaviour.
- `dom.test.mjs`: the real `index.html` driven through jsdom. Covers every view, the forms, dialogs, status messages, calendar, history, and the auth screens.
- `static.test.mjs`: missing element IDs, inline handlers (blocked by the CSP), shell file references, banned dash characters, and secret-key patterns.

The Supabase network calls are replaced by an in-memory fake in the tests. Run the schema and a manual sign-in against your real project before relying on the app.

## 5. Deploy to Netlify

1. Push this folder to a Git repository (GitHub, GitLab, or Bitbucket).
2. In Netlify, choose **Add new site > Import an existing project** and select the repository.
3. Netlify reads `netlify.toml`: build command `node scripts/build-config.mjs`, publish directory `.`. You do not need to change anything.
4. Optional: add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` under **Site configuration > Environment variables**.
5. Deploy. Netlify issues an HTTPS certificate automatically.
6. Copy the live address into Supabase **Site URL** and **Redirect URLs** (step 1.3).
7. Optional: add a custom domain under **Domain management**, then update the Supabase URLs to match.
8. Replace `YOUR-DOMAIN` in the social preview tags of `index.html` with your live domain, so link previews show the image.

## 6. Before launch

- Replace `[date]` and `[contact email]` in `privacy.html` and `terms.html`. These are drafts and should be reviewed before you publish them.
- Install the app on your phone: open the site in Chrome on Android and choose **Install app**. On Windows, use the install icon in Edge or Chrome's address bar.
- Test sign-up, sign-in, password reset (check the link opens the new-password screen), and sign-out on both devices.

## Known limits

- **No offline editing.** The service worker keeps the interface available offline. Saving and loading records requires a connection. Changes made offline are kept on screen and saved when you press Retry or when the browser reconnects.
- **Conflicts are detected, not merged.** If the same day is edited on two devices at once, the second save is refused and the latest version is loaded. Repeat that edit if needed.
- **Habit removal.** Deleting a habit removes its check-ins from the history view. The data stays in the day records but is not displayed.
- **Supabase library version.** The app loads `@supabase/supabase-js@2` from jsDelivr, which resolves to the newest 2.x release. For a fully reproducible build, pin an exact version in `js/main.js`.

## Changes from the original prototype

- Signing out on every page load has been removed. Sessions persist.
- Changing dates can no longer write the previous day's data into the new date.
- Password reset, task editing, and priorities and categories were added.
- Habits now persist across dates, and schedules use real start and end times.
- Conflicting edits from two devices are detected instead of silently overwriting each other.
- Emoji icons were replaced with an SVG icon set. Inline event handlers were removed to comply with the Content Security Policy.
- Failed saves are shown as failed, never as saved.
