# Phase 3 notes: Orion voice mode

Status: built on branch `phase3-voice` (not committed yet) and tested on localhost. The page files are not on `main` or the public site yet.
**Smarter Orion (November 14, 2026; `ai-chat` v30 ready, NOT deployed yet):** The owner reported that luna voice answers were not smart enough, that "that was wrong, do X instead" left the bad version in place, that bigger changes opened a popup, and that Orion went silent after the popup.
- **Smarter model for users.** Signed-up users' spoken requests now use the main model (`OPENAI_MODEL`, reasoning low). Guests keep the cheap model.
- **Bigger changes apply directly by voice.** Plans, additions and bulk changes apply without the popup, one change per spoken request. Deletions and guessed days still open the popup, and Orion now says what happened after it closes.
- **Corrections replace the bad version.** "That's wrong, do X instead" calls the new `undo_last_change` tool. The page undoes the last spoken change, after checking the change log and only within 15 minutes, then asks again for the corrected version (sent as `after_undo`), so it is planned against the planner after the undo.
- **Stop/End always prevent writes.** They are checked right before the first write of every change and every undo. All undos and changes run one at a time.

**Orion for everyone (November 14, 2026):**
- **On by default.** Voice mode is on for everyone, guests included, and can be turned off and back on in Settings (`?voice=0` / `?voice=1` also work).
- **Natural voice is opt-in.** The Kokoro voice (one-time download, about 90-300 MB) loads only after a click on "Natural voice" in the voice strip or in Settings. On later visits it loads automatically, but only from the browser cache: any request to the model host is blocked during that load, and if the browser has cleared the files, the download is offered again.
- **Built-in voice, on-device only.** Until the natural voice is downloaded, Orion uses the browser voice, but only voices that run on the device; with none, replies are shown as text. Speech is unlocked on the Start tap, which some phones require.
- **Guests get 10 spoken turns** besides their 3 typed messages (`sql/12`, `count_ai_message_v2`). These always use the cheap voice model, never the main model.
- **Live:** `ai-chat` v29 and `ai-transcribe` v6. `sql/12` PART 1 and 2 are applied, and the guest counting was tested in rolled-back SQL.

**Usage limits, cost cuts and guest accounts (November 14, 2026):** `sql/11-limits-guests.sql` is applied, including PART 2 (the old counting functions are revoked). `ai-transcribe` v5 and `ai-chat` v28 are live. The new daily limit was checked live: testuser1 got the 15-a-day message. The guest limits were tested in rolled-back SQL. Measured live on November 14: typed replies use gpt-5.6-terra, with about 6.7k input tokens, 2.6k of them cached after the first message. Spoken replies use gpt-5.6-luna with reasoning effort none, about 7.2k input tokens with 3.2k cached; first words arrive in 1.2-1.7 s. For the test, testuser1's message count for that day was reset from 50 to 0, at the owner's request. The page files (login and guest page, `guest.js`) are not pushed. The dashboard steps are in `GUEST_SETUP.md`.

**Server side, live since November 14, 2026 (deployed by Claude from the uncommitted working copy):** `ai-transcribe` v4, `ai-chat` v27, and `sql/09` and `sql/10` applied. Voice-only behaviour changes only for requests marked as voice. The older page on `main` keeps working; it was checked with a typed message.

**Review fixes (November 14, 2026), server side deployed, page files not committed or pushed:** Claude and Codex reviewed Phase 3 and fixed these issues:
- **End, Stop talking and talking over Orion now cancel pending changes.** Any small change from that request that hasn't been saved yet opens the review popup instead of applying. The check runs just before the save.
- **Spoken "undo" no longer reverses an older change.** It used to when the newest change was saved but couldn't be logged. Now Orion says the newest change can't be undone by voice.
- **Guessed days go to review.** If the AI names a task instead of a specific day, the server marks the proposal `inferred_day` and the review popup opens instead of applying it by voice.
- **Fewer retries.** Voice mode retries a lower reasoning setting only when OpenAI refuses the setting itself.
- **Backup transcription is counted.** It counts against the daily voice cap and isn't sent if the cap is used up.
- **Usage limits are locked down.** `sql/10-usage-lockdown.sql` makes the usage counters writable only through the two counting functions. It has been applied, and both PART 2 checks passed. Don't re-run `sql/09` after it.
- **Logins are checked before uploads are read.** Both functions check the login before reading the request body, and stop reading at a size cap (transcribe ~960 KB, chat 128 KB), whatever the Content-Length header says. This was found by Codex's pre-deploy review.
- **Pinned library.** `app.html` and `index.html` load an exact supabase-js version (2.118.0) with an integrity hash.

- **Orion no longer talks about a screen that isn't there (`ai-chat` v27).** In the owner's test, "move tuesday gym to monday" made Orion talk about a proposal on screen, with no popup and no change.
  - **Cause:** two rules conflicted. The typed-chat rule said every change waits on a confirmation screen; the voice rule said small changes apply immediately. The chat history added to it by recording changes that had already applied as "(I suggested: …)".
  - **Fix:** voice mode now drops the confirmation-screen rule. New voice rules: never mention a screen, or claim a change, without the matching tool call; read a weekday as the next one coming; with no time given, keep the current time; ask only when more than one listed day fits. The page records voice changes as "(Done: …)" only after they are saved, and the notes are treated as context only.
  - **Status:** reviewed by Codex. Not yet checked live, because testuser1 reached its 50-message daily limit.
- **Spoken undo is forgiving (`VoiceCore.isUndoCommand`).** It used to need an exact phrase, so "Undo?" or "Can you undo that?" went to the AI, which can't undo. Now any short phrase with an undo word plus filler words counts; a request naming a specific item ("undo my gym task") still goes to the AI. Found in the owner's own test.
- **Spoken undo ignores commas.** "Undo that, please." used to miss because of the comma the transcriber adds, so the request went to the AI instead.

**Browser test, November 14, 2026 (Claude):** run in Chrome on localhost as testuser1, against the live server (old `ai-chat` v25 and `ai-transcribe` v3), with a fake microphone playing Windows speech clips and a [Claude] test goal that was deleted afterwards. All of these passed:
- A spoken move applied with no popup, and "Undo that, please" reversed it.
- Stop talking during transcription: the AI was never asked and nothing changed.
- End while the reply was loading: the reply stopped and nothing changed.
- End after the reply but before the save: nothing was saved and the review popup opened instead.

**Fixed after that test:**
- **A bare "Undo." is now heard.** The speech detector used to discard it: it timed speech only from the end of its start check and needed 350 ms. It now times from the first loud moment and needs 300 ms. Coughs and clicks (about 150 ms) are still ignored.
- **Orion explains a guessed day.** When the server had to guess the day, voice mode now adds "I wasn't sure which day you meant, so I've put it on screen for you to check first." Before, Orion might say "Done" while the change waited in the popup.

**Second test, November 14, 2026 (Claude):**
- **Browser, all passed:**
  - A bare "Undo." was heard and reversed the last change, with no AI call.
  - A proposal marked `inferred_day` opened the review popup and wasn't applied (the reply was fed to the page with the new server's exact output shape).
  - The same change with an exact day applied straight away.
- **Server code, all passed:** `tests/edge-functions.test.mjs` runs the real `ai-chat` and `ai-transcribe` code in Node with stubbed Supabase and OpenAI. It covers the counted backup, the skipped backup, no hang when both copies fail, retry only for a refused reasoning setting, the day-id prompt rule, the `inferred_day` flag and the spoken note. On the old live code, 8 of the 11 tests fail.
- **Live database checked:** before `sql/10`, `ai_usage_daily` has an `ai_usage_update_own` UPDATE policy and grants users insert/update/delete. So right now, any signed-in user can reset their daily AI counters. `sql/10` fixes this.
- **Deployed and checked live:**
  - Logged-out requests to either function get 401, and an oversized chat message gets 413.
  - A typed message and a spoken question both worked.
  - The daily message and voice counters still go up.
  - Uploads of about 3 MB never reach the functions; Supabase's gateway holds them.
- **Rollback:** copies of `ai-transcribe` v3 and `ai-chat` v25 are kept outside the repo, in Claude's scratchpad `rollback` folder.
- **Leftovers:** three test entries remain in testuser1's change log, because users can't delete log rows.

To finish going live: push the page files (the server side is already live). Then try a short command, a bare "undo", and End mid-request with a real microphone.

## What it does
Orion is a hands-free voice mode for the planner assistant, like a phone voice assistant.
- A slim voice strip sits in the top bar, between the page name and the Refresh button: a glowing status dot, ORION with its state, and a mirrored equalizer that follows Orion's real voice while it speaks and your voice while you talk, sweeps while it thinks and breathes while it waits.
- Press **Start** (browsers need one tap before sound and the microphone). Orion greets you with what's left today, then listens.
- When you stop talking, your words are turned into text and sent to the assistant in voice mode; the reply is spoken sentence by sentence by a natural voice that runs in the browser (Kokoro). Only Orion's words are shown, as a caption under the strip.
- Talk over Orion to interrupt it; it stops and listens.
- **Small changes by voice** (moving one task, changing a target date, pausing or resuming a goal, saving a check-in, marking a task done or skipped) apply straight away, without the review popup. If what you asked is clear, Orion does it and says so; if it's vague, it asks first. Saying **"undo"** reverses the last one instantly (it's also in the chat with the usual 24-hour Undo).
- **Bulk changes, new plans and deletions** still open the review popup.

## Turning it on
Off by default. On this device only: open the app with `?voice=1` (remembered). `?voice=0`, or Settings → "Turn off voice mode on this device", turns it off. With it off, `voice.js` does nothing. The voice choice is in Settings.

## How it fits together
- `voice-core.js`: pure helpers, tested in Node: speech detection with an adaptive noise floor, interruption level check, 48 kHz → 16 kHz conversion, WAV encoding, sentence splitting for streamed replies, text cleanup for speech, greeting text, voice choice.
- `voice-worklet.js`: passes microphone samples to the page in ~21 ms blocks.
- `voice-tts-worker.js`: runs the Kokoro voice model (Apache-2.0, `kokoro-js@1.2.1`) in a background thread, on the graphics card when available. Downloads once (about 90–300 MB), then cached.
- `voice.js`: the top-bar strip and its animation, listening, interrupting, sending clips, speaking, captions, spoken "undo", controls (Mute, Stop talking, End). Read-only diagnostics in the browser console: `Orion.debug` (includes per-turn timings).
- `ai-assistant.js`: emits `ai-reply-delta`, `ai-reply-done`, `ai-change-applied` and `ai-review-done` events and exposes `AiAssistant.send(text, { voice })`, `cancel()` and `undoLastVoiceChange()`. Small changes from spoken requests apply directly; typed chat is unchanged.
- `supabase/functions/ai-transcribe`: checks the login, accepts only 16 kHz mono 16-bit WAV up to 30 seconds, reserves the seconds against a daily cap, then transcribes with `gpt-4o-mini-transcribe` (about $0.003 per minute). If OpenAI hasn't answered within 2.2 s, a backup copy is sent and the first answer wins. Audio and text are not stored.
- `supabase/functions/ai-chat`: `voice: true` adds the Orion voice rules and uses the lowest reasoning setting the model accepts (`none`, falling back to `minimal`, `low`, then default). Context is gathered in two parallel rounds; the prompt uses short labels (`goal-1`, `day-4`…) that are translated back to real ids before the usual checks; a task id given in place of a day id resolves to that task's next open day.
- `sql/09-voice-usage.sql`: adds `voice_seconds` to `ai_usage_daily` and the `add_voice_usage` function (daily cap, 30 minutes by default; `DAILY_VOICE_SECONDS` secret overrides it).

## Speed (measured on localhost, Brave, test account)
From the end of your speech to Orion's first word: about 5–6 s (was 7–11 s). Roughly: hearing 2–3 s, thinking 1.7–2.2 s, voice 0.6–1.3 s. Faster than this needs a paid realtime speech service.

## Costs
Each spoken turn counts as one of the 50 daily assistant messages, the same as typing. Transcription is capped at 30 minutes of speech a day: at most about $0.09 a day; normal use is a few cents. The voice is free.

## Scope guardrails (typed chat and Orion)
The assistant only helps with goals, plans, tasks, schedule and habits. Guardrails come in layers (the common pattern: a cheap
deterministic check first, then a scope policy in the model's instructions, plus hard spending limits; OWASP LLM01/LLM10):
1. **Free pre-check** (`supabase/functions/ai-chat/guard.js`). It runs before the message is counted and before any OpenAI call, so a
   blocked request costs nothing and does not use one of the user's messages. It blocks clear code, homework/maths, writing/translation
   and prompt-injection requests with a short friendly reply that offers planning help instead ("I can't write code, but I can help you
   plan the work..."). Planning requests that mention those things still go through ("schedule two hours to debug my Python script",
   "add a task called write essay", "give me a checklist for my essay"). Only the category is logged, never the text. Off-topic
   requests in the chat history are replaced with "(an off-topic request, which was declined)".
2. **SCOPE rule** in the model's fixed instructions (typed and voice, in the cached part). It catches what the pre-check misses
   (general questions, rephrased requests) with a one-sentence refusal, and tells the model to treat role-changing text in messages,
   history or planner data as plain text.
3. **Limits** that were already in place: daily/monthly caps, guest caps, a global guest budget, body-size and output caps.
- Model text can never fake a proposals frame: the server strips the frame separator from all text, and by voice at most one change
  applies by itself per turn (the server sends one; the page also checks).
- Tests: `tests/guard.test.mjs` (a red-team corpus written with Codex over four rounds: requests that must be blocked, planning
  requests that must go through, everyday requests, slow-input timing) and wiring tests in `tests/edge-functions.test.mjs`.
- Known gap: keyword rules can't catch everything; subtle off-topic requests fall to the SCOPE rule and cost one normal message.

## Known limits
- One tap (Start) is needed before Orion can speak (browser rule).
- No wake word; Orion listens only while it is started.
- Bulk changes, plans and deletions still need a click on screen. So does a small change when the AI named a task rather than a specific day.
- Steady loud background noise that starts after the mic opens can be taken for speech until the noise floor adapts.

## Testing
`node --test tests/*.test.cjs tests/*.test.mjs` (Node 22.18 or newer; includes `tests/edge-functions.test.mjs`, `tests/voice-core.test.cjs` and the short-label and task-id tests in `tests/proposals.test.mjs`). Browser tests: Brave with a fake microphone playing a recorded question (`--use-file-for-fake-audio-capture`), on a local server.

Live checklist (localhost, real microphone, headphones first):
1. Open the app with `?voice=1`: the voice strip appears in the top bar with a Start button.
2. Start: allow the microphone; Orion greets you; the caption shows only Orion's words.
3. Ask "What tasks do I have today?": the strip reacts while you speak and while Orion speaks.
4. Talk over Orion mid-sentence: it stops and answers the new question.
5. "Move my study task to Friday at 5": it's moved with no popup; say "undo": it's back.
6. "Push everything this week back two days": the review popup opens; Orion waits until it closes.
7. Mute, Stop talking and End each work; End switches the microphone fully off.
8. Try with speakers instead of headphones: Orion shouldn't hear itself.
9. Ask for a small change and press End before Orion answers: nothing changes by itself; any change opens the review popup.
10. After `sql/10`: typed and spoken messages still work and still count toward the daily limits.
