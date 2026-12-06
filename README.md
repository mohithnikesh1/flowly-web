<div align="center">

<a href="https://mohithnikesh1.github.io/flowly-web/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/readme/hero-light.svg">
    <img alt="Flowly: plan your goals, build your habits, with Orion, your AI planning partner" src=".github/readme/hero-dark.svg" width="100%">
  </picture>
</a>

<br>

<a href="https://mohithnikesh1.github.io/flowly-web/"><img src=".github/readme/btn-open.svg" alt="Open Flowly" height="52"></a>&nbsp;<a href="https://github.com/mohithnikesh1/flowly-web/releases/latest"><img src=".github/readme/btn-windows.svg" alt="Download the Windows app" height="52"></a>&nbsp;<a href="https://github.com/mohithnikesh1/flowly-web/releases/latest"><img src=".github/readme/btn-mac.svg" alt="Download the Mac app" height="52"></a>

<br><br>

**A goal, habit and calendar planner with a friendly AI that helps you plan, and then gets out of your way.**

</div>

<img src=".github/readme/divider.svg" width="100%" alt="">

## ✨ What Flowly does

<table>
<tr>
<td width="50%" valign="top">

### 🎯 Goals that move
Break a big goal into milestones and tasks. Flowly shows the next step for each goal and how far along you are.

</td>
<td width="50%" valign="top">

### 📅 Your day, at a glance
**Today**, **Week** and **Month** views, one-time and repeating tasks, easy rescheduling, and an **Overdue** page that keeps things from slipping.

</td>
</tr>
<tr>
<td valign="top">

### 🌱 Habits you're cutting down on
Daily check-ins (*Clean*, *Hard Day*, *Slipped*), a consistency score and streaks. Progress over perfection.

</td>
<td valign="top">

### 📈 Progress you can feel
A completion chart, your check-in history, and **points with seven ranks** to climb.

</td>
</tr>
<tr>
<td valign="top">

### 🟡 Orion, your AI partner
Type or **talk** to Orion. It suggests changes that you review and apply (with **Undo**), finds things for you and points them out on the page. Orion needs a free account with a confirmed email; guests get the full planner.

</td>
<td valign="top">

### 🌗 Made to feel good
Light, dark or system theme, installs to your phone's home screen, respects *reduced motion*, and has desktop apps for Windows and Mac.

</td>
</tr>
</table>

<img src=".github/readme/divider.svg" width="100%" alt="">

## 👀 A look inside

<div align="center">
  <img src=".github/readme/today.png" alt="The Today page: tasks for the day, a habit check-in and each goal's next step" width="100%">
  <br><sub><b>Today:</b> your tasks, habit check-ins and each goal's next step, all in one place.</sub>
  <br><br>
  <img src=".github/readme/progress.png" alt="The Progress page: tasks done, milestones reached and check-ins kept" width="100%">
  <br><sub><b>Progress:</b> week, month and year views of what you got done.</sub>
</div>

<img src=".github/readme/divider.svg" width="100%" alt="">

## 💻 Desktop app

Get the Windows and Mac apps from the **[latest release](https://github.com/mohithnikesh1/flowly-web/releases/latest)**. The login page also offers the right one for your computer.

> [!NOTE]
> These are test builds and are not signed yet.
> - **Windows** may say the publisher is unknown: choose **More info**, then **Run anyway**.
> - **Mac** may block it the first time: **System Settings → Privacy & Security → Open Anyway**.

<img src=".github/readme/divider.svg" width="100%" alt="">

## 🛠️ How it's built

```mermaid
flowchart LR
    A["🌐 Website<br/>GitHub Pages"] -->|login and your data| B["🗄️ Supabase<br/>database and sign-in"]
    A -->|ask Orion| C["⚡ Orion's server side<br/>Supabase Edge Functions"]
    C --> D["🧠 OpenAI"]
    E["💻 Desktop app<br/>Tauri"] -->|opens| A
```

- **The site:** plain HTML, CSS and JavaScript with no build step, served by GitHub Pages.
- **Login, data and Orion's server side:** run on Supabase. Row-level security keeps each person's data their own.
- **No secrets here.** `config.js` holds only Supabase's publishable key, which is meant to be public. The AI key stays on the server.
- **`desktop/`:** the desktop app (Tauri), built by `.github/workflows/desktop.yml`.
- **`tests/`:** the site's tests. Run them with Node 22 or newer:

  ```powershell
  node --test "tests/*.test.*"
  ```

- **Try it on your own computer:** serve this folder, then open http://127.0.0.1:8765/

  ```powershell
  python -m http.server 8765 --bind 127.0.0.1
  ```

<div align="center">
<br>
<img src="brand/flowly-symbol-dark.png#gh-dark-mode-only" alt="" width="44">
<img src="brand/flowly-symbol-light.png#gh-light-mode-only" alt="" width="44">
<br>
<sub>Made with care. Plan a little, do a little, every day.</sub>
</div>
