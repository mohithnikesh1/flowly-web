/* Orion shows things. "Take me to ...": it opens a page, a settings section or a goal and can point at a control there.
   "Where is my ... task?": Orion looks the task up in the planner already loaded on this page, opens the day, week or
   month it is on, scrolls to it, outlines it, and (in a live voice session) moves the orb onto it.
   Read-only: nothing is saved or changed, and nothing leaves the device. Uses app.js's db, ui and helpers, like voice.js. */
(function (root) {
  'use strict';
  const doc = root.document;
  const C = root.PlannerCore || (typeof require === 'function' ? require('./planner-core.js') : null);
  const STOP = new Set(['the', 'a', 'an', 'my', 'task', 'tasks', 'is', 'are', 'where', 'find', 'show', 'me', 'for', 'of', 'on', 'to', 'in', 'at', 'called', 'named', 'that', 'this', 'one', 'please', 'it']);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = (s) => norm(s).split(' ').filter((w) => w && !STOP.has(w));

  // How well a title answers the words asked for: 0 (not at all) to 1 (the same).
  function score(query, title) {
    const q = norm(query), t = norm(title);
    if (!q || !t) return 0;
    if (q === t) return 1;
    const qw = words(query), tw = words(title);
    if (!qw.length || !tw.length) return t.includes(q) ? 0.6 : 0;
    const joined = tw.join(' '), asked = qw.join(' ');
    if (joined === asked) return 0.97;
    if (joined.includes(asked)) return 0.85;
    const close = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));
    const hit = qw.filter((w) => tw.some((x) => close(w, x))).length;
    if (!hit) return 0;
    // Every asked word found counts most; extra words in the title cost a little.
    return 0.75 * (hit / qw.length) * (0.7 + 0.3 * Math.min(1, qw.length / tw.length));
  }

  // The best task for the words, and the day of it worth showing: today, else the next one coming, else the latest past one.
  // data: { goals, tasks, task_occurrences }. Returns { task, goal, occurrence, others } or null. Pure (tested in Node).
  function search(data, query, today, visible = () => true) {
    const goals = new Map((data.goals || []).map((g) => [g.id, g]));
    const ranked = (data.tasks || []).map((task) => ({ task, s: score(query, task.title) })).filter((r) => r.s >= 0.3).sort((a, b) => b.s - a.s);
    if (!ranked.length) return null;
    const pick = (taskId) => {
      const rows = (data.task_occurrences || []).filter((o) => o.task_id === taskId && visible(o)).sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
      const open = (o) => o.status === 'pending' || o.status === 'missed';
      return rows.find((o) => o.scheduled_date === today && open(o)) || rows.find((o) => o.scheduled_date === today)
        || rows.find((o) => o.scheduled_date > today && open(o)) || rows.filter((o) => o.scheduled_date < today).pop() || rows[0] || null;
    };
    // Equally good titles: the one with something on the nearest day wins.
    const top = ranked.filter((r) => r.s >= ranked[0].s - 0.05).map((r) => ({ ...r, occurrence: pick(r.task.id) }));
    const distance = (r) => (r.occurrence ? Math.abs(C.daysBetween(today, r.occurrence.scheduled_date)) + (r.occurrence.scheduled_date < today ? 0.5 : 0) : 99999);
    top.sort((a, b) => (b.s - a.s > 0.05 ? 1 : a.s - b.s > 0.05 ? -1 : distance(a) - distance(b)));
    const best = top[0];
    const others = ranked.filter((r) => r.task.id !== best.task.id).slice(0, 3).map((r) => r.task.title);
    return { task: best.task, goal: goals.get(best.task.goal_id) || null, occurrence: best.occurrence, others };
  }

  const timeText = (time) => { if (!time) return ''; const [h, m] = time.split(':'); return ` at ${Number(h) % 12 || 12}:${m} ${Number(h) >= 12 ? 'PM' : 'AM'}`; };
  function dayText(date, today) {
    if (date === today) return 'today';
    if (date === C.addDays(today, 1)) return 'tomorrow';
    if (date === C.addDays(today, -1)) return 'yesterday';
    return 'on ' + C.dateLabel(date, { weekday: 'long' });
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function whenIdle() { for (let i = 0; i < 40 && ui.busy; i++) await sleep(100); return !ui.busy; }
  const inSight = (node) => { const r = node.getBoundingClientRect(); return r.top >= 70 && r.bottom <= root.innerHeight - 12; };
  async function settle(node) {
    if (inSight(node)) return;
    try { node.scrollIntoView({ block: 'center', behavior: root.PlannerMotion && !root.PlannerMotion.enabled() ? 'auto' : 'smooth' }); } catch { node.scrollIntoView(); }
    let last = null, still = 0;
    for (let i = 0; i < 70 && still < 4; i++) { await new Promise((r) => requestAnimationFrame(r)); const top = node.getBoundingClientRect().top; still = last !== null && Math.abs(top - last) < 0.5 ? still + 1 : 0; last = top; }
  }
  let marked = null, markTimer = 0;
  function mark(node) {
    clearTimeout(markTimer); if (marked) marked.classList.remove('orion-found');
    marked = node; node.classList.add('orion-found');
    markTimer = setTimeout(() => { node.classList.remove('orion-found'); if (marked === node) marked = null; }, 6500);
  }

  // Finds the task and shows it. Resolves to { found, shown, text } where text is a plain sentence for Orion to say.
  async function find(query) {
    const asked = String(query || '').trim().slice(0, 120);
    if (!asked || typeof db === 'undefined' || !db.data) return { found: false, shown: false, text: 'Not found: the planner is not ready yet.' };
    const today = C.today(db.timezone);
    const hit = search(db.data, asked, today, (o) => { try { return taskVisible(o); } catch { return true; } });
    if (!hit) return { found: false, shown: false, text: `Not found: no task in the planner matches "${asked}".` };
    const title = hit.task.title, goalPart = hit.goal ? `, in the goal "${hit.goal.title}"` : '';
    const more = hit.others.length ? ` Other tasks with similar names: ${hit.others.map((t) => `"${t}"`).join(', ')}.` : '';
    const occ = hit.occurrence;
    if (!occ) {
      // A task with nothing scheduled in the loaded window (finished, or its goal is paused): open its goal instead.
      if (hit.goal && await whenIdle()) { try { ui.opened.add(hit.goal.id + ':tasks'); openGoal(hit.goal); } catch { /* the goal list still has it */ } }
      return { found: true, shown: Boolean(hit.goal), text: `Found: "${title}"${goalPart} has no day scheduled right now, so its goal is open on screen.${more}` };
    }
    const date = occ.scheduled_date, far = Math.abs(C.daysBetween(today, date)) > 7;
    const where = `"${title}" is ${dayText(date, today)}${timeText(occ.scheduled_time)}${goalPart} (${occ.status}).`;
    if (!await whenIdle()) return { found: true, shown: false, text: `Found: ${where} The planner was busy, so it is not shown on screen.${more}` };
    // Goal details open on top would hide the day being shown.
    const details = doc.getElementById('detail-dialog');
    if (details && details.open) { try { details.close(); } catch { /* stays open */ } }
    // Today: the Today page. Another day: the calendar, by week when it is close and by month when it is far.
    await navigate(() => {
      if (date === today) { ui.page = 'today'; ui.view = 'today'; ui.date = today; ui.selected = today; ui.calmOpen = true; }
      else { ui.page = 'calendar'; ui.view = far ? 'month' : 'week'; ui.date = date; ui.selected = date; }
      if (occ.status === 'completed' || occ.status === 'skipped') ui.opened.add('completed');
    });
    const row = Array.from(doc.querySelectorAll('[data-occurrence]')).find((n) => n.dataset.occurrence === occ.id && n.getClientRects().length);
    const cell = doc.querySelector(`.calendar-day[data-date="${date}"]`) || doc.querySelector(`.week-strip [data-date="${date}"]`);
    const target = row || cell;
    if (!target) return { found: true, shown: false, text: `Found: ${where}${more}` };
    await settle(target);
    mark(target);
    if (row && cell && cell !== target && cell.classList.contains('calendar-day')) cell.classList.add('is-selected');
    if (root.OrionSpace) root.OrionSpace.pointAt(target);
    return { found: true, shown: true, text: `Shown on screen: ${where}${more}` };
  }

  // ---------- "Take me to ... / show me where that setting is" ----------
  const PAGES = { today: 'Today', calendar: 'Calendar', goals: 'Goals', progress: 'Progress', settings: 'Settings', overdue: 'Overdue', assistant_changes: 'Assistant Changes' };
  const SECTIONS = { account: 'Account', appearance: 'Appearance', calendar: 'Calendar', voice: 'Voice Assistant', history: 'Recent Assistant Changes' };
  // Everything on screen a person can look at or use: every button, switch, choice, link, field, menu, row, day and card.
  const TARGETS = 'button, a[href], input:not([type="hidden"]), select, textarea, label, summary, [role="button"], [role="radio"], [role="switch"], [role="tab"], h1, h2, h3, h4, .settings-row, .settings-link, .stat-card, .chart-head, .goal-row, .agenda-row, .rail-row, .item-row, .calendar-day, .progress-goal, .tier-card, .rank-card, .overdue-summary, .deadline';
  const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [role="button"], [role="radio"], [role="switch"], [role="tab"]';
  const NEVER = '#orion, #ai-panel, .orion-fx, [hidden], [inert]';
  // Pointed at, but only ever pressed by the person: Settings (and Assistant Changes), and every confirmation or approval.
  const SETTINGS = '#settings-view, #history-view, .orion-voice-settings';
  const ANSWER_ONLY = '#confirm-dialog, #ai-review-dialog';
  const ROWS = '.agenda-row, .goal-row, .rail-row, .item-row, .progress-goal';
  const SETTINGS_SECTIONS = ['account', 'appearance', 'calendar', 'voice', 'history'];

  // The words a thing is known by: its label for screen readers, the label of a field, a row's title, or its text.
  function labelOf(node) {
    const aria = node.getAttribute('aria-label'); if (aria) return aria;
    if (node.matches('input, select, textarea')) {
      const tied = node.id && doc.querySelector(`label[for="${node.id}"]`);
      const own = tied || node.closest('label');
      const text = own ? (own.querySelector('span') || own).firstChild?.textContent || own.textContent : '';
      return (text || node.getAttribute('placeholder') || node.getAttribute('title') || node.name || '').trim().slice(0, 80);
    }
    if (node.matches(ROWS)) { const head = node.querySelector('h3, h2, h4, .goal-row-title'); if (head) return head.textContent.trim().slice(0, 80); }
    if (node.matches('.settings-row')) { const head = node.querySelector(':scope > span, :scope > label'); if (head) return (head.firstChild?.textContent || head.textContent).trim().slice(0, 80); }
    const title = node.getAttribute('title');
    const own = Array.from(node.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim();
    return (own || node.textContent || title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  // What matches the words, best first. Searches the open window if there is one (the rest of the page is blocked then),
  // else the whole page and the sidebar. Nothing is clicked.
  function candidates(words, interactiveOnly) {
    const open = Array.from(doc.querySelectorAll('dialog[open]')).pop();
    const scope = open ? [open] : [doc.querySelector('main'), doc.querySelector('.sidebar')].filter(Boolean);
    const found = [];
    for (const area of scope) for (const node of area.querySelectorAll(interactiveOnly ? INTERACTIVE : TARGETS)) {
      if (!node.getClientRects().length || node.closest(NEVER) || (node.disabled && !interactiveOnly)) continue;
      if (interactiveOnly && node.disabled) continue;
      const label = labelOf(node); if (!label) continue;
      const s = score(words, label);
      if (s >= 0.5) found.push({ node, s: s + (node.matches(INTERACTIVE) ? 0.02 : 0), label: label.split('\n')[0].trim().slice(0, 60) });
    }
    return found.sort((x, y) => y.s - x.s);
  }
  // A label inside a settings row points at the whole row (its switch or choices are in it).
  const shownNode = (node) => node.closest('.settings-row, .settings-link') || node;
  // Settings shows one section at a time: look through each until the words are found.
  async function inSettings(words, interactiveOnly) {
    if (ui.page !== 'settings') setPage('settings');
    const order = [ui.settingsSection, ...SETTINGS_SECTIONS].filter((k, i, all) => k && all.indexOf(k) === i);
    for (const key of order) {
      ui.settingsSection = key; renderSettings(); await sleep(30);
      const hits = candidates(words, interactiveOnly);
      if (hits.length) return hits;
    }
    return [];
  }
  function control(words) { const hit = candidates(words, false)[0]; return hit ? shownNode(hit.node) : null; }
  async function point(node) {
    await settle(node); mark(node);
    if (root.OrionSpace) root.OrionSpace.pointAt(node);
  }

  // Opens a page (and a view, day, settings section or goal on it) and can point at one thing there.
  // want: { page, view, date, section, goal, point } as checked by the server. Resolves to { shown, text }.
  async function go(want) {
    const w = want && typeof want === 'object' ? want : {};
    const page = Object.prototype.hasOwnProperty.call(PAGES, w.page) ? w.page : null;
    if (!page || typeof db === 'undefined' || !db.data) return { shown: false, text: 'Not shown: that page does not exist in the app.' };
    if (!await whenIdle()) return { shown: false, text: 'Not shown: the planner was busy saving. Ask again in a moment.' };
    const today = C.today(db.timezone), said = [];
    const openDialog = doc.querySelector('dialog[open]');
    if (openDialog && openDialog.id === 'detail-dialog') { try { openDialog.close(); } catch { /* stays open */ } }
    if (page === 'calendar' || (page === 'today' && w.date && w.date !== today)) {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(w.date || '')) ? w.date : (ui.page === 'calendar' ? ui.date : today);
      const view = w.view === 'month' ? 'month' : w.view === 'week' ? 'week' : (ui.page === 'calendar' && ui.view !== 'today' ? ui.view : 'week');
      await navigate(() => { ui.page = 'calendar'; ui.view = view; ui.date = date; ui.selected = date; });
      said.push(`the Calendar, ${view} view${w.date ? ', on ' + C.dateLabel(date, { weekday: 'long' }) : ''}`);
    } else if (page === 'progress') {
      if (['week', 'month', 'year'].includes(w.view)) ui.progressRange = w.view;
      setPage('progress'); said.push(`the Progress page (${ui.progressRange || 'week'})`);
    } else if (page === 'settings') {
      setPage('settings');
      const section = Object.prototype.hasOwnProperty.call(SECTIONS, w.section) ? w.section : null;
      if (section) { ui.settingsSection = section; renderSettings(); }
      said.push(section && ui.settingsSection === section ? `Settings, ${SECTIONS[section]}` : 'the Settings page');
    } else if (page === 'assistant_changes') { setPage('history'); said.push('the Assistant Changes page'); }
    else { setPage(page); said.push(page === 'today' ? 'the Today page' : `the ${PAGES[page]} page`); }
    let text = `Shown on screen: ${said.join('')}.`;
    // A goal by name: its details open (milestones, tasks, check-in history).
    if (w.goal) {
      const goals = (db.data.goals || []).map((g) => ({ g, s: score(w.goal, g.title) })).filter((r) => r.s >= 0.3).sort((a, b) => b.s - a.s);
      if (goals.length) { try { if (page === 'goals' && goals[0].g.status !== ui.filter) { ui.filter = 'all'; render(); } openGoal(goals[0].g); text += ` The goal "${goals[0].g.title}" is open.`; } catch { /* the list still shows it */ } }
      else text += ` No goal matches "${String(w.goal).slice(0, 60)}".`;
    }
    if (w.point) {
      await sleep(60);
      let node = control(w.point);
      if (!node && page === 'settings' && !w.section) { const hits = await inSettings(w.point, false); node = hits.length ? shownNode(hits[0].node) : null; }
      if (node) { await point(node); text += ` Pointing at "${labelOf(node.matches('.settings-row, .settings-link') ? (node.querySelector('span') || node) : node).split('\n')[0].trim().slice(0, 60)}".`; }
      else text += ` Nothing called "${String(w.point).slice(0, 60)}" is on this page, so nothing is pointed at.`;
    }
    return { shown: true, text };
  }

  // ---------- "Show me / press that for me" ----------
  // Orion moves to the thing and points at it; when asked to press it, it presses it exactly as a tap would (the app's own
  // checks and confirmations still run). It points at anything, but never presses: anything in Settings (or Assistant
  // Changes), Orion's own controls and chat, or a confirmation or approval, so the person always makes those choices.
  const nameOf = (hit) => (hit.node.matches('.settings-row') ? labelOf(hit.node) : hit.label);
  // want: { label, page, only_point }. Resolves to { pressed, shown, text }.
  async function press(want) {
    const w = want && typeof want === 'object' ? want : {};
    const label = String(w.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const pointOnly = w.only_point === true;
    const verb = pointOnly ? 'Not shown' : 'Not pressed';
    if (!label || typeof db === 'undefined' || !db.data) return { pressed: false, shown: false, text: `${verb}: I could not tell which button you mean.` };
    if (!await whenIdle()) return { pressed: false, shown: false, text: `${verb}: the planner was busy saving. Ask again in a moment.` };
    if (w.page && Object.prototype.hasOwnProperty.call(PAGES, w.page) && !doc.querySelector('dialog[open]')) {
      const opened = await go({ page: w.page }); if (!opened.shown) return { pressed: false, shown: false, text: opened.text.replace(/^Not shown/, verb) }; await sleep(60);
    }
    let hits = candidates(label, !pointOnly);
    // Settings shows one section at a time: look through the others too.
    if (!hits.length && ['settings', 'history'].includes(ui.page) && !doc.querySelector('dialog[open]')) hits = await inSettings(label, !pointOnly);
    if (!hits.length && !pointOnly) hits = candidates(label, false); // a row or card that opens something when pressed
    // Not on this page and no page was named: look in Settings, then on the other pages.
    if (!hits.length && !w.page && !doc.querySelector('dialog[open]')) {
      hits = await inSettings(label, !pointOnly);
      for (const page of ['today', 'calendar', 'goals', 'progress']) {
        if (hits.length) break;
        await go({ page }); await sleep(60);
        hits = candidates(label, !pointOnly);
      }
    }
    if (!hits.length) return { pressed: false, shown: false, text: `${verb}: nothing called "${label}" is on screen right now.` };
    // Two different things that fit equally well: ask rather than guess.
    const rivals = hits.filter((h) => h.s >= hits[0].s - 0.05 && h.label !== hits[0].label);
    if (rivals.length) return { pressed: false, shown: false, text: `${verb}: more than one thing fits: ${[hits[0], ...rivals].slice(0, 4).map((h) => `"${h.label}"`).join(', ')}. Ask which one.` };
    // Several with the very same words (an "Open" beside each goal): it can't know which, so it asks.
    const twins = hits.filter((h) => h.label === hits[0].label && Math.abs(h.s - hits[0].s) < 0.001);
    // Only showing: point at the first one and say there are more. Pressing: ask which.
    if (twins.length > 1 && pointOnly) { await point(shownNode(hits[0].node)); return { pressed: false, shown: true, text: `Shown on screen: pointing at the first of ${twins.length} called "${hits[0].label}".` }; }
    if (twins.length > 1) return { pressed: false, shown: false, text: `${verb}: there are ${twins.length} called "${hits[0].label}" on screen. Ask which item they mean, or use its full name.` };
    const hit = hits[0], target = shownNode(hit.node), name = nameOf(hit);
    await point(target);
    if (pointOnly) return { pressed: false, shown: true, text: `Shown on screen: pointing at "${name}".` };
    if (hit.node.closest(SETTINGS)) return { pressed: false, shown: true, text: `Not pressed, but shown: pointing at "${name}" in Settings. Settings are for the user to change: tell them to press it themselves.` };
    if (hit.node.closest(ANSWER_ONLY)) return { pressed: false, shown: true, text: `Not pressed, but shown: pointing at "${name}". It answers a confirmation, which only the user does.` };
    await sleep(root.PlannerMotion && !root.PlannerMotion.enabled() ? 0 : 650); // the person sees what is about to be pressed
    const node = hit.node.matches('.agenda-row, .rail-row, .item-row, .progress-goal') ? (hit.node.querySelector('button') || hit.node) : hit.node;
    if (!node.isConnected || node.disabled || node.closest(NEVER) || node.closest(SETTINGS) || node.closest(ANSWER_ONLY)) return { pressed: false, shown: true, text: `Not pressed: "${name}" is no longer available.` };
    if (node.matches('select, input:not([type="checkbox"]):not([type="radio"]), textarea')) { node.focus(); return { pressed: false, shown: true, text: `Shown on screen: "${name}" is a field to fill in; it is ready for the user to type or choose.` }; }
    node.click();
    await sleep(350);
    const dialog = Array.from(doc.querySelectorAll('dialog[open]')).pop();
    const after = dialog ? (dialog.id === 'confirm-dialog' ? ' A confirmation is now on screen for the user to answer.' : ` "${(dialog.querySelector('h2')?.textContent || 'A window').trim().slice(0, 60)}" is now open.`) : '';
    return { pressed: true, shown: true, text: `Pressed "${name}".${after}` };
  }

  const api = { find, go, press, search, score };
  root.OrionPoint = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
