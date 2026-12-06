# Flowly

A goal, habit and calendar planner with **Orion**, an AI planning assistant you can type to or talk to.

**Use it:** https://mohithnikesh1.github.io/flowly-web/

## What it does
- **Planner:** goals with milestones, one-time and repeating tasks, Today, Week and Month views, rescheduling, and an
  Overdue page.
- **Habits you are cutting down on:** daily check-ins, a consistency score and streaks.
- **Progress:** a completion chart, check-in history, and points with seven ranks.
- **Orion:** suggests changes that you review and apply (with Undo), finds things for you, and talks with you by
  voice. A free account with a confirmed email is needed for Orion; guests get the full planner.
- **Looks after you:** light, dark or system theme, installable on a phone's home screen, reduced motion respected.

## Desktop app
Windows and Mac apps are on the [Releases](https://github.com/mohithnikesh1/flowly-web/releases) page, and the login
page offers the right one. They are test builds and not signed yet:
- **Windows** may say the publisher is unknown: choose More info, then Run anyway.
- **Mac** may block it the first time: System Settings, Privacy & Security, Open Anyway.

## How it's built
- **The site:** plain HTML, CSS and JavaScript with no build step, served by GitHub Pages.
- **Login, data and Orion's server side:** run on Supabase. Row-level security keeps each person's data their own.
- **No secrets here.** `config.js` holds only Supabase's publishable key, which is meant to be public. The AI key stays
  on the server.
- **`desktop/`:** the desktop app (Tauri), built by `.github/workflows/desktop.yml`.
- **`tests/`:** the site's tests. Run them with Node 22 or newer: `node --test "tests/*.test.*"`.

To try the site on your own computer, serve this folder and open the address it prints, for example
`python -m http.server 8765 --bind 127.0.0.1`, then http://127.0.0.1:8765/.
