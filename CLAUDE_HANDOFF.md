# Goal Planner — Claude handoff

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
