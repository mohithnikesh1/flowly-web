# Phase 2 notes: AI assistant that proposes and applies changes

Status: built and tested locally by the owner (September 2026). Not yet pushed to the Hugging Face Space. Supabase SQL and the Edge Function were applied by the owner while testing.

## What it does
The assistant reads the user's goals, milestones and upcoming tasks and can PROPOSE changes. Nothing changes until the user reviews a popup and presses the Apply button. Every applied change is logged and can be undone for 24 hours.

| Request type | Proposal action | Limits |
|---|---|---|
| Move one task | `move_occurrence` | pending or missed task, today or later, not on a paused day |
| Change a goal's target date | `change_goal_target_date` | active or paused goal, not in the past |
| Pause or resume a goal | `pause_goal` / `resume_goal` | status must match |
| Create a goal with milestones and tasks | `create_goal_plan` | 1 goal, up to 8 milestones, 15 tasks; pursuit or avoidance |
| Add milestones or tasks to a goal | `add_to_goal` | active goal, same limits |
| Bulk change existing tasks | `bulk_change` (shift, reschedule missed, lighten) | up to 60 tasks, one per reply |

The AI cannot delete anything. Up to 3 single proposals per reply; one plan or addition per reply; one bulk change per reply.

## How it fits together
- `supabase/functions/ai-chat/index.ts`: Edge Function. Reads the user's data (row-level security), calls OpenAI (Responses API, tool calling), streams text, then a separator character and the validated proposals.
- `supabase/functions/ai-chat/proposals.js`: pure rules. Every AI tool call is validated here. The AI only chooses a rule and numbers; for bulk changes this code works out the exact moves.
- `ai-core.js`: page-side parsing, calendar preview models, history helpers (also tested in Node).
- `ai-assistant.js`: chat panel, review popup (Before/After calendar, tick boxes), Undo button in chat.
- `ai-apply.js`: applies and undoes changes with the signed-in user's own session. Re-checks everything at Apply time and refuses if data changed since the suggestion.
- `ai-history.js`: "Recent AI changes" card on the Settings page.
- SQL to run once, in order, in the Supabase SQL Editor: `sql/03-ai-change-log.sql`, `sql/04-ai-change-log-drafts.sql`, `sql/05-ai-change-log-bulk.sql`. (`sql/02-ai-usage.sql` is a reference copy of the existing usage-limit function.)

## Security and privacy
- The OpenAI key lives only in Supabase Edge Function secrets. Nothing secret is in the frontend or in Git.
- The log stores the change type, a short summary and before/after values. It does not store chat text.
- Chat memory is the last 10 messages, kept in the browser and sent with each request. Nothing is saved.
- Usage is capped at 50 messages per day per user.

## Undo rules
Undo works for 24 hours and only if the item has not been edited since. A plan is removed only if nothing in it was edited, completed or skipped. If any check fails, Undo changes nothing and says why. The 24-hour limit is enforced by the page, not the database.

## Testing
Run from the project folder: `node --test tests/*.test.cjs tests/*.test.mjs` (123 tests at the time of writing). Note: pass explicit file patterns, not the folder name.

Live checklist (real site, real assistant). Tick each:
1. Ask a normal question ("What tasks do I have coming up?"): a reply streams and no popup opens.
2. Ask to move one task: popup opens by itself; Before/After toggle works; Cancel says nothing changed.
3. Repeat and press Apply: the calendar jumps to the task; chat shows Undo; Settings lists the change. Undo restores it.
4. Ask to change a target date, then pause and resume a goal. Apply and undo each.
5. Ask for a plan for a new goal (answer its questions). Untick a milestone: its tasks untick; the counter changes. Create, check the Goals page, Undo.
6. Ask for an avoidance goal ("help me cut down on soda"): the plan is gentle and non-punitive.
7. Ask to add a task to an existing goal. Apply and undo.
8. Bulk: "push this week back 2 days"; "reschedule my missed tasks, 2 per day"; "lighten next week to 2 tasks a day". Untick one task, Apply, Undo.
9. Refusals: apply a change, edit the same item by hand, press Undo: it refuses. Ask for something too large: it explains the limit.
10. Ask it to delete a goal: it says it cannot.
11. Reload the page after applying a change: it is still listed in Settings with Undo.
12. Phone-width layout: popup is a bottom sheet with the buttons visible.
13. Send more than 50 messages in a day (or lower DAILY_MESSAGE_LIMIT temporarily): a clear limit message appears.

## Known problems and limits
- Pause/resume boundary can be off by one day in timezones behind UTC (kept as delivered).
- The assistant sees goals, milestones and tasks from about two weeks ago to 30 days ahead (bulk checks look further).
- If the assistant replies with only a proposal and no sentence, the chat says "I've suggested a change. Please review it."
- The Undo button in the chat disappears on reload; use Settings instead.
- Untracked folder `supabase/functions/old-ai-chat/` was not created by this work and is left alone.

## Ideas for later (not started)
- AI-assisted deletion with stronger confirmation.
- Recording check-ins and progress by chat.
- Voice conversations and public multi-user sign-up (Phase 3).
