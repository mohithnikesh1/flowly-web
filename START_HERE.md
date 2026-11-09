# Install your Phase 1 update

> **This is history.** Phase 1 and Phase 2 are already installed and live, so you don't need these steps. For the current state, read `PHASE2_NOTES.md` and `CLAUDE_HANDOFF.md`.

**For the redesigned interface, start with `UI_UPDATE.md`. If you already installed the Phase 1 SQL, there is no new SQL to run for the UI.**

This package extends your existing Hugging Face / Supabase app. It does not create a new project or require payment, Node.js, an OpenAI key, or a new hosting service.

## 1. Install the small database update

1. Extract this ZIP on your computer.
2. Open `sql/01-phase1-finish.sql` in VS Code.
3. Copy its full contents into a **new query** in your existing Supabase project's **SQL Editor**.
4. Run it. Look for “Phase 1 update installed.”

The script adds a function that saves goal status and pause history in one transaction, a version check, and indexes for duplicate prevention. It keeps your tables, data and existing RLS policies. It checks the required fields and RLS before making changes. It does not rebuild your database.

If it reports a missing field, duplicate records or another error, stop and send the error text to ChatGPT. The transaction rolls back; do not drop your existing tables. Your original schema SQL was not supplied, so compatibility must be confirmed at this step.

## 2. Copy the project files

Open the `goal-planner` folder inside this ZIP. Copy its contents into the **existing** `goal-planner` folder you already use in VS Code, replacing matching files. Do not place another goal-planner folder inside that folder.

The main files are:
- `app.html`, `app.js`, `style.css`, `auth.js` (updated)
- `planner-core.js`, `planner-data.js` (new and required)
- `index.html`, `favicon.svg` (redesigned sign-in and app icon)
- `config.js`, `.gitattributes` (preserved from your upload)
- `README.md` (original Hugging Face YAML preserved; project notes appended)
- `sql/`, `tests/`, and the setup/handoff documents

`config.js` contains the same Supabase project URL and **publishable** key you uploaded. No OpenAI key, password or privileged Supabase key was added. If you changed config locally after uploading it, keep your newer local config instead.

## 3. Check it locally

Use your existing VS Code Live Server workflow: right-click `index.html` and choose **Open with Live Server**. Sign in with an existing test account.

1. Confirm your existing goals, milestones and tasks are present.
2. Create an avoidance goal starting today. Save a clean-day check-in: the score should become **52**. Change it to a lapse: it should become **40**, not 42 (the corrected entry replaces the old result).
3. Open **Week** and **Month**, select a day, and confirm its tasks appear below the calendar.
4. Reschedule a disposable pending task, reload, and confirm it appears only on the new date. Complete it and verify it stays completed after refreshing.
5. Pause a disposable goal: its Today tasks/check-in prompt disappear. Switch the goal filter to **Paused goals**, then Resume. A pause and resume on the same local day excludes no full day.
6. Sign out and sign in as your second test user. Confirm they see only their own records.
7. Reload and confirm saved changes persist.

Use disposable goals for deletion tests: deleting a goal or task still permanently deletes its dependent history. Archiving a goal preserves its history.

If the site says “One-time setup needed,” run step 1 in the same Supabase project used by config.js and reload.

If a button appears to do nothing, read the status message near the bottom of the page or inside the open dialog. If login fails, confirm the manually created test account and password. There is no public signup form. Keep Supabase's **Allow new users to sign up** setting disabled during personal testing; hiding signup UI alone does not disable the API.

## 4. Push once

When the local checks pass, open the VS Code terminal inside your existing project folder:

```bash
git add app.html app.js index.html favicon.svg UI_UPDATE.md auth.js style.css planner-core.js planner-data.js README.md sql tests START_HERE.md PHASE1_NOTES.md CLAUDE_HANDOFF.md
git commit -m "Complete Phase 1 planner: calendar, check-ins and pause history"
git push
```

Keep using your existing Hugging Face repository. This package does not contain a .git directory or change your remote.

Open your existing Space after the update and hard-refresh it. Repeat login, one calendar action and one check-in. Supabase is shared by your local and hosted app, so your test changes should appear in both.

## Your real account

You can keep testing with the two test accounts. When ready, manually create your own account in Supabase Authentication, as you did for the test users. The app initializes that account's timezone profile when it first signs in. No private credentials need to be sent to ChatGPT or Claude.

## What has actually been verified

ChatGPT ran JavaScript syntax, static asset-reference, pure logic, simulated data-layer and simulated DOM interaction checks. These are not live Supabase/RLS or real-browser layout tests. The SQL update has not been applied to your project, and this package has not been pushed or deployed by ChatGPT. Steps 1–4 complete your installation and live verification.
