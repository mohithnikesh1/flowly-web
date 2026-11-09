# Phase 2 notes: AI assistant that proposes and applies changes

Status: live. Pushed to the Hugging Face Space on September 20, 2026; the wrap-up (recording by chat, AI-assisted deletion; checklist items 14–19) went live on November 9, 2026 with Edge Function `ai-chat` version 20. The 13-point live checklist below was run on October 1–2, 2026 (locally, against the real Supabase project and OpenAI); all 13 passed after the fixes listed under "Fixes after the live checklist".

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
| Record how a day went for an avoidance goal | `log_checkin` | active avoidance goal; today or up to 7 days back; not before tracking starts or on a paused day; may replace a saved check-in |
| Mark a task done or skipped | `set_task_status` | pending or missed task scheduled today or up to 7 days back |
| Delete a goal, milestone or task | `delete_goal` / `delete_milestone` / `delete_task` | only when the user names it; one deletion per reply, never combined with other suggestions; active or paused goals only; no single days (skip or reschedule instead) |

Up to 3 single proposals per reply; one plan or addition per reply; one bulk change per reply; a deletion always on its own. The deletion popup shows exactly what is removed, keeps Delete disabled until "I understand this removes its history" is ticked, and offers "Archive instead" for goals.

## How it fits together
- `supabase/functions/ai-chat/index.ts`: Edge Function. Reads the user's data (row-level security), calls OpenAI (Responses API, tool calling), streams text, then a separator character and the validated proposals.
- `supabase/functions/ai-chat/proposals.js`: pure rules. Every AI tool call is validated here. The AI only chooses a rule and numbers; for bulk changes this code works out the exact moves.
- `ai-core.js`: page-side parsing, calendar preview models, history helpers (also tested in Node).
- `ai-assistant.js`: chat panel, review popup (Before/After calendar, tick boxes), Undo button in chat.
- `ai-apply.js`: applies and undoes changes with the signed-in user's own session. Re-checks everything at Apply time and refuses if data changed since the suggestion.
- `ai-history.js`: "Recent AI changes" card on the Settings page.
- SQL to run once, in order, in the Supabase SQL Editor: `sql/03-ai-change-log.sql`, `sql/04-ai-change-log-drafts.sql`, `sql/05-ai-change-log-bulk.sql`, `sql/06-pause-local-date.sql`, `sql/07-ai-change-log-recording.sql`, `sql/08-ai-change-log-delete.sql`. (`sql/02-ai-usage.sql` is a reference copy of the existing usage-limit function.)

## Security and privacy
- The OpenAI key lives only in Supabase Edge Function secrets. Nothing secret is in the frontend or in Git.
- The log stores the change type, a short summary and before/after values. It does not store chat text.
- Chat memory is the last 10 messages, kept in the browser and sent with each request. Nothing is saved.
- Usage is capped at 50 messages per day per user. Empty or too-long messages are rejected before they are counted (since version 19).
- Deletion keeps a full copy of the removed rows (including check-in notes) in the change log so Undo can restore them. The copy is cleared after Undo, and after the 24-hour window ends (done by the page when Settings is opened, so an unopened Settings can leave an expired copy until then). The one-line summary stays.
- For check-ins, the assistant sees only the results of the last 14 days, not the reflection notes. A note is saved only if the user described the day; the popup shows it with a tick box to leave it out.

## Undo rules
Undo works for 24 hours and only if the item has not been edited since. A plan is removed only if nothing in it was edited, completed or skipped. Undoing a check-in restores the earlier result and note, or removes the check-in if there was none. Undoing a task result puts the task back as pending or missed. Undoing a deletion restores every saved row with its original id (completions, check-ins and pause history included) and re-links a milestone's tasks; it is refused if the item exists again or its goal was deleted since, and a restore that fails part-way is removed again. If any check fails, Undo changes nothing and says why. The 24-hour limit is enforced by the page, not the database.

## Testing
Run from the project folder: `node --test tests/*.test.cjs tests/*.test.mjs` (168 tests at the time of writing). Note: pass explicit file patterns, not the folder name.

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
14. Recording: say how today went for an avoidance goal. The popup shows old → new result, the score and streak change, and the note tick box. Save, check the score, Undo.
15. Correct an earlier day ("actually I slipped on Saturday"): it replaces the saved result; Undo restores the old one. A date more than 7 days back is refused.
16. Say you finished a task, then that you skipped another: each popup shows its week; Apply and Undo each.
17. Ask to delete a test goal: the popup lists what goes, Delete stays disabled until the box is ticked, and Cancel changes nothing. Try "Archive instead", then reactivate.
18. Delete a test goal, task and milestone (one at a time). Check they are gone, then Undo each: everything returns, including completed days and check-ins; the milestone's tasks are linked again.
19. Ask to delete something along with another change: only one suggestion is kept. Ask to delete a single day: it offers skip or reschedule.

## Fixes after the live checklist (October 2026)
- The AI can move all-day tasks (a blank time now means "keep the current time").
- Bulk "reschedule missed, N per day" places N missed tasks per day from today; tasks already scheduled are not counted. "Lighten" keeps each day in the range at the limit and moves extras to the days right after it, N per day. (Before, both counted existing tasks and pushed work weeks away on a full calendar.)
- Pause and resume dates are saved as the user's local date (`sql/06-pause-local-date.sql`) and read as plain dates by the app and the Edge Function. The timezone off-by-one is fixed.
- The AI's instructions say 00:00 is midnight and 12:00 is noon.
- On phones, the assistant button and panel sit above the bottom navigation.
- The Settings "Recent AI changes" list refreshes after Apply or Undo in the chat.
- Undoing a same-day pause removes the empty pause record it would leave behind.

## Known problems and limits
- Pause records saved before October 2, 2026 use the old UTC date, so they may start a day off. Only test goals were affected.
- The assistant sees goals, milestones and tasks from about two weeks ago to 30 days ahead (bulk checks look further).
- If the assistant replies with only a proposal and no sentence, the chat says "I've suggested a change. Please review it."
- The Undo button in the chat disappears on reload; use Settings instead.
- Untracked folder `supabase/functions/old-ai-chat/` was not created by this work and is left alone.

## Ideas for later (not started)
- AI-assisted deletion with stronger confirmation: built November 2026 (see the table above).
- Recording check-ins and task results by chat: built November 2026 (see the table above).
- Voice conversations and public multi-user sign-up (Phase 3).
