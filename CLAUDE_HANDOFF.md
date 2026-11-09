# Goal Planner — Claude handoff

## Latest status (November 9, 2026): maintenance done, Phase 2 wrap-up in progress
The owner wants the Phase 2 wrap-up to go live in one rollout at the end, from the local branch `phase-recording`. Scope: recording by chat, schedule editing and AI-assisted deletion, all built and tested locally. Don't deploy, push or run SQL piecemeal.
- Rollout, in this order: run `sql/07` then `sql/08`; the owner merges `phase-recording` into `main` and pushes; deploy `ai-chat` as version 20 (`supabase/functions/ai-chat`, verify_jwt off); run checklist items 14–19 in `PHASE2_NOTES.md` with [Claude]-marked test data on testuser1, then clean up.
- AI-assisted deletion: see the table and Undo rules in `PHASE2_NOTES.md`. Before deleting, a full copy is saved in the change log; Undo restores rows with their original ids. Until `sql/08` runs, the live log rejects delete entries, so the app refuses to delete (verified safe).
- Schedule editing, built and tested locally: see "Schedule editing" in `PHASE1_NOTES.md`. No SQL needed. The confirmation box also now fits its content (it used to stretch to nearly full height).
- The Supabase project had been paused for inactivity; it was restored. Public sign-up is now off. Leaked-password protection needs the Pro plan, so it is not on.
- Live checks passed in Brave: planner flows, AI Apply/Undo (move, plan, bulk), the AI refusing deletion, and two-account isolation (testuser2 cannot read, edit, delete or attach to testuser1's data).
- Commit 56c2c86: empty or too-long messages no longer use the daily AI limit. Edge Function `ai-chat` version 19 is deployed.
- New feature, built and tested locally (147 tests): recording check-ins (`log_checkin`) and task results (`set_task_status`) by chat, with review popup and Undo. Live rollout needs `sql/07-ai-change-log-recording.sql`, function version 20, a push of the page files, and checklist items 14–16 in `PHASE2_NOTES.md`.
- Testing tip: an automated browser must keep the window rendering (in front); the review popup's close event waits for a screen frame.

## Earlier status (October 2, 2026): Phase 2 live and checked
Phase 2 was pushed to the Hugging Face Space on September 20. On October 1–2 Claude (Claude Code) ran the 13-point live checklist on a local server against the real Supabase project; all points passed after fixes (all-day AI moves, bulk per-day limits, timezone pause dates, phone layout, Settings refresh). Those fixes are committed and pushed, `sql/06-pause-local-date.sql` is applied, and Edge Function `ai-chat` is at version 18. See "Fixes after the live checklist" in `PHASE2_NOTES.md`. Next: choose the next feature (candidates in `PHASE2_NOTES.md`, "Ideas for later"). The September 20 status below is history.

## Earlier status (September 20, 2026): Phase 2 built and locally verified
Claude (Cowork) led Phase 2. The AI assistant now proposes and applies changes with preview, confirmation and Undo: single edits, goal plans (new goal with milestones and tasks, or additions to a goal), and bulk edits. Phase 1 is complete and live. Phase 2 has been tested by the owner on a local server against the real Supabase project and real OpenAI; it is **not pushed** to the Hugging Face Space and mostly **not committed** (only steps 1-2 were committed, in becea46). Read `PHASE2_NOTES.md` for architecture, limits, SQL order, testing and the live checklist. Older text below is history; where it says Phase 1 SQL is unapplied, it has since been applied.

## Ownership and latest status
ChatGPT is temporarily leading until the user explicitly hands back to Claude. Read this log and the complete accompanying source before continuing. There is no automatic conversation synchronization.

The user asked ChatGPT to finish Phase 1 in one batch and supplied the eight current frontend/repository files. ChatGPT built the remaining Phase 1 code and installation package. **The new SQL is not applied to the user's Supabase project; the package is not pushed/deployed; live user verification is pending.** Do not describe those steps as completed.

## Architecture and fixed constraints
- Hugging Face Static Space/repository: https://huggingface.co/spaces/mohithnikesh/goal-planner (Public, user-selected after private asset errors).
- Plain HTML/CSS/JavaScript, Supabase Free database/Auth/RLS. No framework migration or new hosting service.
- Only OpenAI API usage may cost money. Existing OpenAI key remains with the user until Phase 2 Supabase Edge Function secrets. Never request it or place it in frontend, Git, handoff or chat. The user handles spending.
- Phase 1 contains no AI. Phase 2: typed AI, Edge Functions TypeScript/Deno, preview/confirmation and bulk change history/Undo. Voice/public registration later.
- Single-user/testing now; data isolation designed for multiple users. Public registration remains out of scope; Supabase signup disablement still needs owner confirmation.
- Dark neutral styling preserved and expanded. Final accent/typography mockups were previously deferred.
- User wants faster bundled implementation, complete files and short concrete installation instructions. Do not assume pasted code has been applied.

## Baseline and changes
Baseline: user-uploaded app.html, app.js, auth.js, config.js, index.html, README.md, style.css and .gitattributes. The preceding conversation reported working login, goals, milestones and Tasks/Today, but no live authenticated access or original database schema SQL was supplied to ChatGPT.

Changed:
- app.html: responsive planner surface, Today/Week/Month navigation, day agenda, overdue work, goal filter and shared editor dialog.
- app.js: complete UI for existing goals/milestones/tasks plus check-ins/history, scoring, calendar, occurrence reschedule, pause/resume, finish/reactivate and archive/reactivate. Safe DOM text/value assignments.
- style.css: extends the established dark neutral design across calendar/dialog/mobile layouts.
- auth.js: duplicate-submit prevention and visible login/session errors.
- README.md: original Hugging Face YAML preserved; instructions appended.

New:
- planner-core.js: pure date/recurrence/pause/scoring rules.
- planner-data.js: paginated user-scoped reads, profile initialization, reconciliation and mutations.
- sql/01-phase1-finish.sql: **unapplied** additive compatibility preflight, uniqueness/support indexes, authenticated version function, and atomic SECURITY INVOKER goal state/pause-history RPC.
- tests/: pure-rule, simulated persistence and simulated DOM tests.
- START_HERE.md: one SQL step, copy files, live checks, then git push.
- PHASE1_NOTES.md: exact rules, limitations and implementation references.

Preserved: index.html, config.js and .gitattributes. Supplied config contains only a Supabase URL/publishable key; no passwords or privileged/API secrets added.

## Product behavior
- Milestone completion determines pursuit progress. Goals without milestones show counts, not invented percentages.
- Tasks support once/daily/every N days/selected weekdays, optional milestone/time/end date. Today + Week + Month show/edit dated occurrences. Rescheduling preserves ID and sequence; Complete/Skip/Undo preserves history.
- Calendar generation defaults through today +60 days, extending for a more distant displayed calendar. Stable sequence identities are anchored to original start_date.
- Reconciliation catches up past dates on load/refresh. Conditional missed updates do not overwrite concurrent completions/rescheduling; conflict-ignore insertion preserves existing records. No background job.
- Pending tasks become missed only after their local calendar date ends. Earlier unfinished tasks appear in Needs attention.
- Avoidance prompts appear in day agendas and goal history; 14 recent entries with more available and an arbitrary past-date correction dialog. Optional note/reflection.
- Score starts at 50; clean +2, difficult-but-avoided +1, lapse -10, missed -5 percentage points, clamped after each chronological event. Score and streaks are derived. Ordinary task skips do not affect them.
- Clean/difficult extend check-in consistency streak; lapse/missed reset it; unlogged today and paused dates neither add nor reset. Past corrections recalculate everything.
- Saved IANA profile timezone is authoritative. Failure to load/create a profile stops initialization rather than silently using UTC.
- Pause dates excluded from pause date inclusive to resume date exclusive, in saved timezone. Same-day pause/resume excludes no whole day. Finish/Archive also open inactivity periods; Reactivate closes them. Existing check-ins are preserved but excluded while paused.
- Goal archive preserves history. Existing goal/task cascade deletion and milestone SET NULL deletion assumptions remain; no FK actions changed.

## Validation and limits
33 tests passed: 18 pure-rule + 10 simulated data-layer + 5 simulated DOM interaction tests. Syntax and local asset-reference checks passed. Tests cover dates/DST, recurrence, scores, pauses, correction, duplicate generation, concurrency-sensitive missed updates, 1,000+ pagination, profile failures, month navigation, quoted titles and rescheduling identity.

**Not verified:** actual Supabase migration execution/RLS/PostgREST integration, real-browser rendering, login to live account, or deployment. Simulated scoped reads are not proof of server RLS. Original seven-table schema/trigger definitions remain unknown beyond supplied code/conversation.

The app requires the migration/version check before enabling planner writes. A mismatch is reported, not bypassed. Existing inactive legacy goals without pause history are not automatically backfilled because the historical stop date is unknown.

Previously deferred refinements remain separate from this Phase 1 delivery: editing an existing template's recurrence/start/end/time, task-level pause controls, manual milestone reordering, changing a saved timezone, AI/bulk Undo, voice and public signup. Individual occurrence rescheduling and goal-level pause now work. Personal-scale full-history reads are paginated; schedules over 100 years fail explicitly.

## Next action
User installs according to START_HERE.md, runs the short real two-user checklist, then commits/pushes to their existing Space. If SQL fails, obtain the exact error and original schema; do not drop/recreate the database. If live verification passes, record the date and commit/deployment state here before moving to Phase 2.

## UI redesign — latest update, September 11, 2026

User approved combining **Concept 01 / Quiet Precision** (charcoal/lavender restrained styling) with **Concept 02 / Daily Focus** (daily schedule layout), including smooth animations. Three image concepts were supplied before authorization to code. Concept 03 was not selected.

Implemented in the complete `Goal_Planner_UI_Update.zip` package:
- `app.html`: sidebar and mobile bottom navigation, focused Today/Calendar view with a goal/check-in rail, separate Goals/Progress/Settings views, slide-in goal-detail and editor dialogs, styled confirmation dialog, and completion celebration.
- `app.js`: preserves existing database actions while composing those views; quick task creation first selects an active goal; compact occurrence action menus; goal summaries open full detail drawers containing milestone/task/check-in history controls; daily check-ins stay in the focus rail. Week/Month selection updates both agenda and check-in rail.
- `style.css`: charcoal surfaces, lavender active controls/progress, restrained green check-in accents, responsive layouts, readable text sizes, keyboard focus, native-dialog backdrops, small contextual menus, mobile safe-area padding, and matching login styling.
- `index.html`: updated login presentation, same form IDs and authentication logic. `favicon.svg`: original functional brand mark.
- Motion: page/date transitions; successful task check feedback followed by row exit and regrouping; keyed progress-fill interpolation; dialog open/close; hover/press/menu feedback; one-off goal-completion toast. Most transitions 150–250ms; progress 420ms. Motion occurs only after successful mutations. Both OS reduced motion and a device-local optional setting disable motion. No animation library or paid service is required.
- All existing recurrence, pause, scoring, ownership-filtering and data-layer logic remains in `planner-core.js` / `planner-data.js`, unchanged by this redesign. No new SQL for the UI. Prior `sql/01-phase1-finish.sql` is still a prerequisite only if the previous Phase 1 package has not been installed.

Implementation choices and boundaries:
- The mockups were inspiration, not screenshots of the delivered application. Unrequested mockup content such as Notes/Habits tabs, task priorities, decorative quotes and invented durations was not added.
- Task records do not store durations. The new day timeline groups dated task occurrences by scheduled hour, labels their exact time, and does not invent end times or imply one-hour duration. Dense hours expand to fit their tasks. All-day work stays above the timeline.
- Retained and restyled the existing Week/Month calendars. FullCalendar/Basecoat/Lucide were researched as options but are not installed in this update; custom HTML/CSS and small fixed SVG UI icons preserve the existing buildless project. No React migration.
- Settings shows the existing account and saved timezone plus a local motion preference; it does not silently modify timezone or add public registration.
- Browser-native modal dialogs preserve focus containment. Destructive confirmation focuses Cancel first; completing a task retains keyboard focus when its row is re-rendered.
- No dragging, duration editing, AI, voice, new backend, or hosting migration was added.

Verification:
- The existing 28 core/data tests passed; 12 simulated DOM checks passed (40 total).
- Added checks for navigation and goal drawer, complete/undo, failed-save behavior, midnight/late task grouping, quick-add selection, canceling deletion, and reduced-motion suppression.
- HTML IDs/asset references and JavaScript syntax checked.
- No actual browser layout/motion QA or live Supabase tests were performed in this environment. The updated files have not been pushed to Hugging Face or applied on the user's computer by ChatGPT. Do not claim deployment or installation is finished.

Continue from these complete files. Preserve the UI direction, data model, key privacy rules and free-hosting constraint. The user requested a maintained handoff so Claude can resume later; there is still no automatic sync between assistants.

## Fluid motion update — September 11, 2026

User requested a more fluid visual treatment while retaining nearly all of the approved UI, then authorized implementing both ambient light and smoother interface movement. This is delivered as `Goal_Planner_Fluid_Update.zip`; preserve the earlier `Goal_Planner_UI_Update.zip` as a rollback option.

Changed `app.html`, `index.html`, `app.js`, `style.css`. New `planner-motion.js`, `ambient.js`, `FLUID_UPDATE.md`, `preview.html`, `preview-login.html`, `preview-data.js`, `preview-login.js`, `tests/motion.test.cjs`. Updated `tests/ui.test.cjs` and these notes.

- `ambient.js`: original WebGL domain-warped aurora light, fluid-looking rather than a physics fluid solver. On login and Today header only; gentle desktop pointer interaction. Static CSS fallback for unavailable graphics. Caps rendering resolution and cadence, reduces mobile cost, pauses for hidden/offscreen state, handles context loss/restoration.
- `planner-motion.js`: sampled spring keyframes via native Web Animations; navigation/date gliders; FLIP movement of keyed visible rows/cards; animated nested sections; goal-completion ripple; animation cancellation on channel replacement and reduced-motion changes.
- `app.js`: hooks the new motion into existing views, moves saved task rows instead of fading them out first, animates progress back to zero, keeps successful-save-first feedback. Preview-aware login redirect only for explicitly marked preview pages.
- Local `gp-ambient` switch is independent from `gp-reduce-motion`. OS reduced motion suppresses both interface and ambient animation. Storage failures do not stop the UI or override the live Reduce checkbox.
- Preview pages use actual UI code plus a disconnected in-memory sample adapter. They omit Supabase SDK/config/data layer; CSP blocks connect/form submission; changes reset on reload. They share local motion preferences with other pages on the same origin. Keep demo files out of the production script chain.
- No changes to `planner-core.js`, `planner-data.js`, `auth.js`, Supabase schema, recurrence, score rules or keys. No new hosting, dependencies, paid services or Phase 2 work.

Validation: 49 passing automated tests (18 core, 10 data, 13 simulated app/preview, 8 motion/ambient lifecycle), plus syntax and asset references. Motion and WebGL tests use stubs: they do not verify actual rendering or GPU performance. No browser visual QA, live Supabase tests, deployment or user installation performed by ChatGPT. User should first open `preview-login.html` from the separate extracted folder, then apply according to `FLUID_UPDATE.md` if satisfied.

The newest sections supersede previous UI implementation notes where they differ. In particular task rows now use positional transitions rather than the prior exit fade. ChatGPT still owns the temporary implementation until the user hands it back; no automatic sync with Claude.
