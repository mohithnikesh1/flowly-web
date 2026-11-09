# Phase 1 implementation notes

## Delivered feature scope

- Existing login/logout with persisted Supabase sessions; repeated login submissions disabled; logout errors surfaced.
- Goals: create/read/edit/delete, pursuit and avoidance types; optional descriptions and dates.
- Milestones: create/read/edit/delete, complete/uncomplete with completion timestamps, pursuit-goal progress.
- Tasks: one-time, daily, every N days, and selected weekdays; optional milestone, local time and end date; title/description/milestone editing; confirmed permanent deletion.
- Today, Monday-start Week, and Month views, previous/next navigation and a Today shortcut. Selecting a calendar day opens its editable agenda. Goal and milestone target dates are shown in the day agenda.
- Task occurrence Complete/Skip/Undo; individual rescheduling preserves the existing ID and sequence number. Pending historical work has a paginated “Needs attention” list.
- Avoidance check-ins in the day agenda and in each goal's history; optional reflection/trigger note; correction of a selected past date; 14 recent history rows with “Show more.”
- Calculated consistency score, current/longest check-in streak and successful-day totals; separate from pursuit progress.
- Goal Pause/Resume, Finish/Reactivate and Archive/Reactivate, backed by atomic status/history writes. Archive preserves data.
- Automatic catch-up and conflict-safe occurrence/check-in generation; pagination avoids silently truncating history at the API response limit.

## Exact scheduling and scoring rules

- Existing `profiles.timezone` is authoritative. It is only created when missing, using the browser's IANA timezone. Failed profile access stops initialization instead of silently switching to UTC. Changing a saved timezone is intentionally not exposed in the UI because it would reinterpret historical date-only rows.
- All-day and timed tasks retain a local date and optional local time; completion timestamps are real instants. Date arithmetic uses UTC only as a neutral calendar arithmetic representation and never adds 24 hours to a local wall-clock instant.
- Pending tasks are considered missed **after their local calendar date ends**, not immediately after their optional time. This gives a full day to complete the task. Users can complete, skip or reschedule missed work.
- Default generation is through today +60 days, inclusive. Viewing a more distant calendar period extends the horizon through its displayed month grid. Start and end dates are respected.
- Recurrence sequence numbers are anchored to the original template start. Paused dates consume their sequence position but do not generate new occurrences. Existing rescheduled/completed/skipped rows are never overwritten by generation.
- Automatic insertion uses `ON CONFLICT DO NOTHING` through Supabase upsert with `ignoreDuplicates: true`. This preserves records when two tabs generate the same date. Missed-state updates are conditional on both the old pending state and scheduled date.
- Avoidance backfill covers tracking start through yesterday. Today is unlogged until explicitly checked in. Missing eligible past days become missed entries, inserted without overwriting real check-ins.
- A pause excludes complete local dates from the pause date **inclusive** to the resume date **exclusive**. The resume date is active. A same-day pause/resume excludes no full day after resuming. Current pauses have no end date. Existing check-ins on paused dates are preserved but excluded from score/streak calculations.
- Finish and Archive also open an inactivity interval, stopping further check-in penalties. Reactivate closes the interval. An inactive legacy goal without a recorded pause history is not backfilled because its stopping date is unknown; migrate such records deliberately, rather than guessing.
- Score baseline 50; clean +2; difficult day (behavior avoided) +1; lapse −10; missed −5. Clamp to [0,100] after **each** chronological record. These are product defaults, not clinical measurements.
- Clean/difficult days extend the check-in streak. Lapse/missed reset it. Paused days and an unlogged today neither add to nor reset it. Earlier corrections recalculate from the preserved history.
- Ordinary task skips/misses do not change avoidance scores.
- Pursuit progress is completed milestones / total milestones. No milestones means no fabricated percentage. Adherence is separately labelled as completed tasks on elapsed days of the current Monday-start week.

## Database update

`sql/01-phase1-finish.sql` is additive and assumes the seven existing tables. It does not replace RLS policies or ownership triggers, and does not change foreign-key deletion actions. A preflight verifies required fields and RLS flags.

`gp_transition_goal(uuid,text)` is SECURITY INVOKER, checks auth.uid(), restricts status values, locks the user's goal row, and changes pause history/status in one transaction. Public/anonymous execute is revoked; authenticated execute is granted. The function uses a validated SQL literal to support either the existing enum or text status column.

`gp_phase1_version()` is an authenticated version check used to explain missing setup before the app starts writing scheduling data.

Two uniqueness indexes support upserts even if differently named equivalent constraints already exist. The existing `(task_id, sequence_number)` and `(goal_id, checkin_date)` identities remain unchanged. If old data violates uniqueness, the transaction fails rather than deleting duplicates.

The original schema SQL and live signed-in connection were not supplied. The migration has not been executed against the user's project. Existing triggers, enum definitions and RLS remain an integration checkpoint.

## Compatibility and performance boundaries

- No framework/build-system change: static HTML/CSS/JS and the existing Supabase JavaScript v2 CDN import.
- Original config.js, index.html, .gitattributes and README YAML are preserved.
- No AI, Edge Functions, new API keys, paid services or public signup added.
- Existing goal/task cascade deletion and milestone SET NULL behavior are assumed from the supplied working implementation. Archive is the nondeleting alternative for goals.
- Schedule editing (added November 2026): Edit task changes the repeat pattern, weekdays, interval, end date and time from an "applies from" date (today or later), after a confirmation that says what will happen. A pattern change splits the task: the old schedule ends the day before and keeps its history, and a new task with the same title starts on that date (recurrence numbers are anchored to the start date, so a pattern can't change in place). A task that hasn't started and was never touched has its schedule replaced instead. Time-only and end-date-only changes are made in place. Days the user completed, skipped, moved or added a note to are never removed. Ended schedules are listed as "Ended" under the current one. Logic: `PlannerCore.scheduleChange` and `PlannerData.changeSchedule`. Manual milestone reordering remains deferred.
- No task-level pause history/UI is added; pausing is at goal level. Existing inactive task statuses are respected.
- Personal-scale MVP loads the signed-in user's rows with pagination and reconciles on startup/refresh. It does not run a background server or scheduled job; missed data catches up next time the user opens it. Supabase availability/free-plan limits still apply.
- Schedules longer than 100 years fail with an explicit error rather than silently truncating. A large backdated history may take longer to reconcile.
- Editing data simultaneously in multiple tabs remains last-write-wins for intentional edits; bulk AI previews/undo and collaborative editing are Phase 2/later. Conflict-safe insertion and conditional missed-state updates specifically protect automatic generation.

## Validation

Run `node --test tests/*.test.cjs` with Node 18+ if desired. Node is used only for development tests; the app itself does not require Node.

- 18 pure-rule tests: timezone boundaries, DST/date arithmetic, all recurrence types, fixed sequence identity, invalid schedules, pause/resume, backfill, score clamps, streak correction, and milestone progress.
- 10 simulated data-layer tests: repeated/concurrent insertion, preserved completed/skipped/rescheduled records, paused backfill, conditional updates, pagination beyond 1,000 rows, profile errors, check-in validation, scoped reads.
- 5 simulated DOM-flow tests: startup/enabled controls, month selection, quoted-title edit, check-in save/score, and rescheduling identity.
- These simulations run the real planner files with mocked services/DOM. They do not prove server RLS, real PostgREST behavior, browser layout or the migration. Complete the live checklist in START_HERE.md.

## Primary implementation references

- Supabase upsert and conflict options: https://supabase.com/docs/reference/javascript/upsert
- Supabase database functions / invoker security: https://supabase.com/docs/guides/database/functions
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security

## Phase 2 remains separate

Typed AI, secret-backed Edge Functions, preview/confirmation of AI actions, bulk Undo/change history, voice, and public-user AI access controls are not included. The user's existing OpenAI key stays under their control and is not needed for Phase 1.


## UI revision
See `UI_UPDATE.md` and the latest section of `CLAUDE_HANDOFF.md`. The UI now uses separate views, summaries and detail drawers while preserving the data rules described above. Timed tasks are grouped by hour without inventing durations. No additional backend or SQL was introduced by the UI revision.
