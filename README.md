---
title: Goal Planner
emoji: 👁
colorFrom: green
colorTo: red
sdk: static
pinned: false
license: other
---

Check out the configuration reference at https://huggingface.co/docs/hub/spaces-config-reference


# Goal Planner

A personal goal, milestone and calendar planner using a Hugging Face Static Space and Supabase, with an AI planning assistant.

**Status:** Phase 1 (planner) and Phase 2 (AI assistant, including recording by chat, schedule editing and AI-assisted deletion) are complete and live. Phase 3 (voice and public sign-up) has not started.

- Today / Week / Month calendar and individual rescheduling
- Goal and milestone management
- One-time and repeating tasks with completion history
- Avoidance check-ins, consistency score and streaks
- Goal pause/resume and archive with preserved history
- AI assistant that proposes changes you review and apply, with a 24-hour Undo

Implementation rules and limitations: [PHASE1_NOTES.md](PHASE1_NOTES.md) and [PHASE2_NOTES.md](PHASE2_NOTES.md).
Agent handoff: [CLAUDE_HANDOFF.md](CLAUDE_HANDOFF.md).
Original Phase 1 install steps (history): [START_HERE.md](START_HERE.md).

Keep OpenAI and Supabase privileged keys out of this repository. The OpenAI key lives only in Supabase Edge Function secrets. config.js uses only the Supabase publishable key.


## UI redesign
The Quiet Precision interface combines charcoal/lavender styling, a daily timeline, responsive navigation and reduced-motion-aware animations. See `UI_UPDATE.md` for installation. This UI update needs no additional SQL beyond the existing Phase 1 prerequisite.

## Optional fluid motion update
See [FLUID_UPDATE.md](FLUID_UPDATE.md). Open `preview-login.html` locally for a disconnected sample preview; `index.html` remains the real login entry.
