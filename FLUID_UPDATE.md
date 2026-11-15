# Try the fluid UI update

The existing charcoal/lavender design and planner features remain. This adds flowing lavender light and more continuous interface movement.

## Preview before replacing anything
1. Extract `Goal_Planner_Fluid_Update.zip` into a separate folder.
2. Inside its `goal-planner` folder, open **preview-login.html** in your browser, or use VS Code Live Server.
3. Move your pointer slowly over the login background. Click **Open sample planner** to try Today, Calendar, Goals and the drawers.
4. Complete a sample task, change the selected date, and open a goal's Milestones section. Finish a sample goal to see its completion ripple.
5. In **Settings → Motion**, compare Ambient effects on/off, then Reduce interface animations.

These two preview pages use an in-memory sample workspace, make no Supabase/API calls, and reset on reload. They never ask for a real password. Their content-security policy blocks network connections and form submission. Animation preferences are stored locally on the device; other pages on the same origin share them.

The preview uses the actual app UI and animations. Its sample adapter is only for demonstration, not a replacement for the production database layer. Date and time examples follow your browser timezone.

## What changed
- Original fluid-looking lavender aurora behind login, and a quieter version behind Today’s heading. Desktop pointer motion gently disturbs the light.
- Gliding navigation and date highlights, spring entrances for drawers and views, animated expansion, and positional transitions when visible task/goal rows move.
- Task feedback still waits for a successful save. The calendar's hour spacing remains meaningful.
- Progress fills now animate increases and decreases, including returning to zero.
- Ambient effects can be turned off independently. Reduce interface animations and the operating system's reduced-motion setting disable motion, including the light.
- The light pauses when offscreen or the tab is hidden, uses lower resolution/rate on touch devices, and falls back to a static glow when WebGL is unavailable.

The background is procedural aurora light, not a physics-based fluid simulation. No extra library, build tool, paid service, database migration or API key is needed for this update.

## Apply it to your project
After trying the preview:
1. Keep a copy of your current working project so you can revert the appearance.
2. Copy these files into your existing project, replacing matching files: `app.html`, `app.js`, `index.html`, `style.css`, **`planner-motion.js`**, **`ambient.js`**. The last two are new and required for the effects.
3. Copy `FLUID_UPDATE.md`, `CLAUDE_HANDOFF.md` and `tests/` to keep the notes and checks current. Keep your current `config.js`.
4. Run `index.html` with Live Server and check login, a task completion, a goal drawer and the Motion switches with your account. This normal page uses your real Supabase data.

The ZIP is also a complete project snapshot. If you have not installed the preceding Phase 1 package, its original one-time SQL prerequisite still applies; see `START_HERE.md`. There is no additional SQL for this animation update.

When happy with the local result, commit and push from your existing project:

```bash
git add app.html app.js index.html style.css planner-motion.js ambient.js FLUID_UPDATE.md CLAUDE_HANDOFF.md tests
git commit -m "Add flowing ambient light and smoother planner motion"
git push
```

Preview pages are optional local demonstrations and do not need to be published. Keep `preview.html`, `preview-login.html`, `preview-data.js`, `preview-login.js`, `app.js`, `planner-core.js`, `planner-motion.js`, `ambient.js`, `style.css` and `favicon.svg` together if keeping a standalone preview.

## Validation
49 automated checks passed: core rules, simulated persistence, app interactions, motion cancellation, reduced-motion behavior, ambient fallback/lifecycle, and disconnected preview initialization/complete/undo. JavaScript syntax and local HTML references also checked.

These checks do not prove browser rendering, shader compilation on your GPU or frame rate. Actual browser visual testing and live Supabase testing remain for the local preview. ChatGPT has not pushed these files, deployed the update or changed your database.
