<div align="center">

<a href="https://mohithnikesh1.github.io/flowly-web/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/readme/hero-light.svg">
    <img alt="Flowly — Plan your goals. Build your habits." src=".github/readme/hero-dark.svg" width="100%">
  </picture>
</a>

<br>

<a href="https://mohithnikesh1.github.io/flowly-web/"><img src=".github/readme/btn-open.svg" alt="Open Flowly" height="52"></a>&nbsp;<a href="https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.1/Flowly_0.1.1_x64-setup.exe"><img src=".github/readme/btn-windows.svg" alt="Download Flowly for Windows x64" height="52"></a>&nbsp;<a href="https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.1/Flowly_0.1.1_universal.dmg"><img src=".github/readme/btn-mac.svg" alt="Download Flowly for macOS" height="52"></a>

<br><br>

<sub>Windows and Mac downloads are unsigned v0.1.1 test builds. <a href="https://github.com/mohithnikesh1/flowly-web/releases/latest">Latest release</a></sub>

</div>

# Flowly

Flowly puts your goals, daily tasks and habit check-ins on one calendar. Drag a task to another day, or ask Orion to move it for you.

[Watch the calendar demo](https://mohithnikesh1.github.io/flowly-web/?home=1#tour) · [Log in](https://mohithnikesh1.github.io/flowly-web/?auth=login) · [Create an account](https://mohithnikesh1.github.io/flowly-web/?auth=signup)

## Get started

- **On the web**, [open Flowly](https://mohithnikesh1.github.io/flowly-web/) and choose **Continue as Guest** to start planning without an email. The homepage demo shows Orion moving piano practice, adding coffee with a friend and breaking a presentation into three steps.
- **On Windows and Mac**, the app opens directly to **Log In**. You can also choose **Create Account** or **Continue as Guest**. If you’re already signed in, Flowly opens your planner.
- **To keep your guest planner**, choose **Sign Up** inside the planner and confirm your email before logging out. If you log out as a guest, you can’t recover that planner.

<img src=".github/readme/divider.svg" width="100%" alt="">

## Plan a day

**Today** shows what’s on your calendar, which habits need a check-in and what’s next for each goal. In this example, Alex has four tasks left and 296 points.

![Today shows a history paper outline scheduled for 10 AM, two reading tasks and a habit check-in.](.github/readme/today.png)

- **Goals** connect tasks to milestones. “Outline the essay” belongs to the first draft of Alex’s history paper.
- **Calendar** lets you switch between Day, Week and Month, schedule recurring tasks and drag work to another day.
- **Check-ins** track habits you’re cutting down on. Choose **Clean**, **Hard Day** or **Slipped**. Keeping a habit on a hard day earns six points.

Checking off the outline earns 10 points. Alex goes from 296 to 306, reaches **Builder** at 300 and lights up the first petal on Sunday’s flower. Open **Progress** to see all seven ranks and review your week, month or year.

![Progress shows Builder at 306 points, seven daily flowers and weekly totals for tasks, milestones and check-ins.](.github/readme/progress.png)

The planner starts in Light. In **Settings → Appearance**, choose Light, Dark or System for each device. Flowly also respects your reduced motion preference.

## Ask Orion

Orion is optional. To use it, confirm your account email and turn on AI in Flowly. Choose **Ask Orion** to type or **Talk to Orion** to speak.

| Try asking | What Orion does |
| --- | --- |
| “Move piano practice to Thursday.” | Finds the task and moves it to the new day after any required review. |
| “Help me prepare for Friday’s presentation.” | Breaks the goal into steps you can put on the calendar. |
| “How many of today’s tasks are complete?” | Counts the completed tasks scheduled for today. |
| “What did I finish today?” | Names tasks you checked off today in your time zone, even if they were scheduled earlier. |

In **chat**, you review proposed edits before applying them. In **voice**, most edits save immediately. Orion asks before deleting anything in either mode. Use **Undo** to reverse a supported change.

<img src=".github/readme/divider.svg" width="100%" alt="">

## Desktop app

[Windows x64 installer](https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.1/Flowly_0.1.1_x64-setup.exe) · [Mac disk image for Intel and Apple silicon](https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.1/Flowly_0.1.1_universal.dmg) · [All releases](https://github.com/mohithnikesh1/flowly-web/releases)

These are unsigned test builds. Windows or macOS may display a publisher warning. The desktop app loads the hosted planner, so it needs an internet connection. Website updates reach the desktop app when it reloads.

## Run locally

The website uses plain HTML, CSS and JavaScript. No build step is required. From the repository root, start a local server and open [127.0.0.1:8765](http://127.0.0.1:8765/).

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

> [!IMPORTANT]
> The checked-in [configuration](config.js) connects to Flowly’s live Supabase project. Signing in, editing a planner or using Orion locally affects the account you use.

Run the frontend tests with Node.js 22 or newer.

```powershell
node --test "tests/*.test.*"
```

## How it works

```mermaid
flowchart LR
    D["Desktop · Tauri"] -->|loads| W["Flowly web app · GitHub Pages"]
    W -->|sign-in and planner data| S["Supabase Auth and Postgres"]
    W -->|Orion chat and voice| F["Supabase Edge Functions"]
    F -->|reads planner context| S
    F --> O["OpenAI"]
```

- GitHub Pages serves [the homepage and login form](index.html) and [the planner](app.html). The [entry script](landing/entry.js) selects the first screen.
- The [Tauri desktop app](desktop/) loads the same frontend. [GitHub Actions](.github/workflows/desktop.yml) builds the installers.
- Supabase handles sign-in and stores planner data. Its Edge Functions handle Orion chat and voice. The browser uses a publishable Supabase key. The OpenAI key stays on the server.

<div align="center">
<br>
<img src="brand/flowly-symbol-dark.png#gh-dark-mode-only" alt="" width="44">
<img src="brand/flowly-symbol-light.png#gh-light-mode-only" alt="" width="44">
<br>
<a href="https://mohithnikesh1.github.io/flowly-web/">Open Flowly</a> · <a href="https://github.com/mohithnikesh1/flowly-web/releases/latest">Latest release</a>
</div>
