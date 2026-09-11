# Install the new interface

This is the complete Goal Planner project, with the approved charcoal/lavender design, daily timeline, mobile layout and smooth animations. It includes all files from the previous Phase 1 package.

## Copy the update
1. Extract `Goal_Planner_UI_Update.zip`.
2. Open its `goal-planner` folder. Copy the contents into your existing local `goal-planner` folder, replacing matching files. Do not nest another goal-planner folder inside it.
3. Keep your existing `config.js` if you changed it since the upload. Only the Supabase URL and publishable key belong there.
4. Open `index.html` using VS Code Live Server and log in.

**No database change is needed for this UI redesign.** If you have never installed the previous Phase 1 package, complete the one-time SQL step in `START_HERE.md` first. The app also tells you if that prerequisite is missing. Do not create new tables or a new Supabase project.

## What moved
- **Today:** dated tasks on an hourly schedule, all-day tasks above it, completed/skipped work in an expandable group, earlier unfinished tasks below. Goals and check-ins are on the right (below on smaller screens).
- **Calendar:** Day, Week and Month views; select a day to manage its occurrences. Hour groups represent scheduled times, not task durations.
- **Goals:** concise goal cards. Choose **View goal** for milestones, tasks, history, editing, pause/resume and archive. The three-dot menu contains secondary actions, including Delete.
- **Progress:** milestone completion and avoidance consistency with recent check-in history. This uses your actual data.
- **Settings:** account/logout, saved timezone and a reduced-motion preference. Your device's reduced-motion setting is always respected.
- **Add task:** choose the goal first when you have more than one active goal.

## Quick local check
Use disposable test records for deletion. Your local and live app share the same Supabase data.

1. Switch between Today, Calendar, Goals and Progress. Resize the browser to check mobile navigation.
2. Complete a task: the check animates after saving, and the task appears in Completed. Undo it.
3. Open a goal, complete a milestone and watch its progress update. Edit a task and reschedule one occurrence.
4. Save and then edit a daily check-in. Confirm its score and history update.
5. Open a Delete confirmation and click Cancel. Confirm the record remains.
6. Turn on Reduce interface animations in Settings. Repeat navigation and task actions.
7. Log out from Settings, log back in, and confirm saved state remains.

Keyboard: Tab moves through controls; Enter activates a focused button; Space/Enter opens a focused three-dot menu; Escape closes a dialog or an open menu. Failed saves show a message and do not play a success animation.

## Push the update
Once the local checks pass, run these in your existing project's VS Code terminal:

```bash
git add app.html app.js index.html style.css favicon.svg auth.js planner-core.js planner-data.js README.md sql tests START_HERE.md PHASE1_NOTES.md CLAUDE_HANDOFF.md UI_UPDATE.md
git commit -m "Redesign planner UI with responsive timeline and smooth animations"
git push
```

Open your existing Hugging Face Space and hard-refresh with Ctrl+Shift+R. If an old layout remains, close and reopen the tab after the Space finishes updating.

## Verification status
40 automated logic and simulated DOM checks passed, plus JavaScript syntax and HTML asset checks. These are not actual browser layout/motion tests or live Supabase tests. ChatGPT has not deployed the update or changed your database.
