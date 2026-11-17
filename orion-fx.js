/* When Orion adds or moves a task, a small dot leaves the orb and travels to where the task now lives:
   it grows into the task's row when that day is on screen, or settles under the day in the week strip / calendar.
   Purely visual: no network, no saving, and it can never hold up or fail a change. With Reduce motion it does nothing
   (the page then shows the usual "Change applied" message instead). Uses app.js's db and ui, like voice.js does. */
(function (root) {
  'use strict';
  const doc = root.document;
  const MAX_ROWS = 3, MAX_DAYS = 5, MAX_EXTRA = 4, STAGGER = 110, SAFETY_MS = 3000;
  let generation = 0, layer = null, safety = 0;
  const held = new Map(); // node -> the inline opacity it had before it was hidden for a landing

  const enabled = () => (root.PlannerMotion ? root.PlannerMotion.enabled() : !(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches));
  const inView = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < root.innerHeight && r.right > 0 && r.left < root.innerWidth;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const token = (name, fallback) => { try { return getComputedStyle(doc.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; } };

  function hold(node) { if (node && !held.has(node)) { held.set(node, node.style.opacity); node.style.opacity = '0'; } }
  function release(node) { if (held.has(node)) { node.style.opacity = held.get(node); held.delete(node); } }
  function cancel() {
    generation++;
    clearTimeout(safety);
    for (const node of Array.from(held.keys())) release(node);
    if (layer) { layer.remove(); layer = null; }
  }
  function stage() {
    if (!layer) { layer = doc.createElement('div'); layer.className = 'orion-fx'; layer.setAttribute('aria-hidden', 'true'); }
    // An open window (Goal details) is drawn above the page, so the dots fly inside it to stay visible.
    const host = Array.from(doc.querySelectorAll('dialog[open]')).pop() || doc.body;
    if (layer.parentElement !== host) host.append(layer);
    return layer;
  }

  // The task's row, if it is drawn on the page (it may still be scrolled out of sight).
  const rowFor = (id) => Array.from(doc.querySelectorAll('[data-occurrence]')).find((n) => n.dataset.occurrence === id && n.getClientRects().length) || null;
  const fullyInView = (node) => { const r = node.getBoundingClientRect(); return r.top >= 60 && r.bottom <= root.innerHeight - 8; };
  // Brings a row into sight (smoothly) and resolves once the page has stopped moving. False if cancelled meanwhile.
  function bringIntoView(row, mine) {
    if (fullyInView(row)) return Promise.resolve(true);
    try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { row.scrollIntoView(); }
    return new Promise((resolve) => {
      const started = performance.now(); let last = null, still = 0;
      const check = () => {
        if (generation !== mine || !row.isConnected) { resolve(false); return; }
        const top = row.getBoundingClientRect().top;
        still = last !== null && Math.abs(top - last) < 0.5 ? still + 1 : 0; last = top;
        if ((still >= 4 && performance.now() - started > 120) || performance.now() - started > 1100) { resolve(true); return; }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  }
  function dayFor(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
    const node = doc.querySelector(`.week-strip [data-date="${date}"]`) || doc.querySelector(`.calendar-day[data-date="${date}"]`);
    return node && node.getClientRects().length && inView(node.getBoundingClientRect()) ? node : null;
  }

  // One dot from `from` to `to` along a gentle arc. Resolves true when it arrived (false if cancelled on the way).
  function fly(from, to, delay, mine) {
    const dot = doc.createElement('span'); dot.className = 'orion-fx-dot'; stage().append(dot);
    const dx = to.x - from.x, dy = to.y - from.y, dist = Math.hypot(dx, dy) || 1;
    // The control point sits beside the straight line, on its upper side, so the path bows like a toss.
    let nx = -dy / dist, ny = dx / dist; if (ny > 0) { nx = -nx; ny = -ny; }
    const lift = Math.min(150, dist * 0.3), cx = from.x + dx / 2 + nx * lift, cy = from.y + dy / 2 + ny * lift;
    const gold = token('--accent-fill', '#f4c542'), grey = token('--label-3', '#8e8e96');
    const frames = Array.from({ length: 31 }, (_, i) => {
      const t = i / 30, p = ease(t), q = 1 - p;
      const x = q * q * from.x + 2 * q * p * cx + p * p * to.x, y = q * q * from.y + 2 * q * p * cy + p * p * to.y;
      // It swells as it leaves the orb, then shrinks to the size of the little day dot.
      const scale = t < 0.18 ? 0.4 + 2.2 * (t / 0.18) : 2.6 - 1.6 * ((t - 0.18) / 0.82);
      return { offset: t, transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%) scale(${scale.toFixed(3)})`, opacity: Math.min(1, t * 12), backgroundColor: t < 0.55 ? gold : grey };
    });
    const animation = dot.animate(frames, { duration: Math.max(620, Math.min(1150, 480 + dist * 0.5)), delay, easing: 'linear', fill: 'both' });
    return animation.finished.then(() => generation === mine && dot.isConnected ? dot : (dot.remove(), null), () => { dot.remove(); return null; });
  }
  const fade = (dot) => { const a = dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards', composite: 'replace' }); a.finished.then(() => dot.remove(), () => dot.remove()); };

  function landOnRow(row, origin, delay, mine) {
    hold(row);
    if (!inView(row.getBoundingClientRect())) { release(row); return; }
    const r = row.getBoundingClientRect(), inset = Math.min(28, r.width / 2);
    fly(origin, { x: r.left + inset, y: r.top + r.height / 2 }, delay, mine).then((dot) => {
      release(row);
      if (!dot) return;
      fade(dot);
      // The row opens out of the point where the dot landed.
      const reach = Math.ceil(Math.hypot(r.width, r.height)) + 8;
      row.animate([{ clipPath: `circle(5px at ${inset}px 50%)`, opacity: 0.5 }, { clipPath: `circle(${reach}px at ${inset}px 50%)`, opacity: 1 }], { duration: 560, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
  }
  function landOnDay(day, origin, delay, mine) {
    const mark = day.querySelector('.date-dot') || day.querySelector('.day-events') || day;
    const strip = mark.classList.contains('date-dot');
    if (mark !== day) hold(mark);
    const r = (strip ? mark : day).getBoundingClientRect();
    fly(origin, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, delay, mine).then((dot) => {
      release(mark);
      if (!dot) return;
      if (strip) { dot.remove(); mark.animate([{ transform: 'scale(.2)' }, { transform: 'scale(2.6)', offset: 0.45 }, { transform: 'scale(1)' }], { duration: 460, easing: 'cubic-bezier(.22,1,.36,1)' }); }
      else { fade(dot); mark.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' }); }
    });
  }


  // ---------- What changed: a snapshot of the planner before a change, compared after the page is redrawn ----------
  const sig = (...v) => v.map((x) => (x == null ? '' : String(x))).join('|');
  function snapshot() {
    const d = db.data;
    return {
      occ: new Map(d.task_occurrences.map((o) => [o.id, o.scheduled_date])),
      tasks: new Map(d.tasks.map((t) => [t.id, sig(t.title, t.status, t.recurrence_type, t.scheduled_time, t.end_date, t.milestone_id)])),
      goals: new Map(d.goals.map((g) => [g.id, sig(g.title, g.status, g.target_date, g.description)])),
      milestones: new Map(d.milestones.map((m) => [m.id, sig(m.title, m.status, m.target_date)])),
      // Automatic "missed" rows the app fills in are not something the person did.
      checkins: new Map(d.avoidance_checkins.filter((c) => c.status !== 'missed').map((c) => [c.goal_id + '|' + c.checkin_date, c.status + '|' + (c.note || '')])),
    };
  }
  const shown = (n) => n && n.getClientRects().length && inView(n.getBoundingClientRect());
  // Something inside a folded section (Goal details > Milestones): the section's heading stands in for it.
  function visible(node) {
    if (!node) return null;
    if (shown(node)) return node;
    const folded = node.closest && node.closest('details:not([open])');
    const head = folded && folded.querySelector(':scope > summary');
    return shown(head) ? head : null;
  }
  function firstShown(selector) { for (const n of doc.querySelectorAll(selector)) { const v = visible(n); if (v) return v; } return null; }
  // The most visible place a goal is drawn: its open details, its row on Goals, Up next, Check-ins or Progress.
  const goalNode = (id) => firstShown(`dialog[open] [data-goal="${id}"]`) || firstShown(`[data-goal="${id}"]`);
  function extras(snap) {
    const d = db.data, out = [];
    const goalsNav = () => firstShown('.main-nav [data-page="goals"]');
    for (const g of d.goals) {
      const before = snap.goals.get(g.id);
      if (before === sig(g.title, g.status, g.target_date, g.description)) continue;
      const node = goalNode(g.id);
      out.push({ node: node || goalsNav(), fresh: !before && Boolean(node) });
    }
    for (const m of d.milestones) {
      const before = snap.milestones.get(m.id);
      if (before === sig(m.title, m.status, m.target_date)) continue;
      const own = doc.querySelector(`[data-milestone="${m.id}"]`), node = visible(own);
      out.push({ node: node || goalNode(m.goal_id) || goalsNav(), fresh: !before && node === own });
    }
    for (const t of d.tasks) {
      const before = snap.tasks.get(t.id);
      if (before === sig(t.title, t.status, t.recurrence_type, t.scheduled_time, t.end_date, t.milestone_id)) continue;
      const own = doc.querySelector(`[data-task="${t.id}"]`), node = visible(own);
      // A new task usually shows up on a day (handled with the task days); here only its line in Goal details.
      if (node) out.push({ node, fresh: !before && node === own });
      else if (before) { const g = goalNode(t.goal_id); if (g) out.push({ node: g, fresh: false }); }
    }
    for (const c of d.avoidance_checkins) {
      if (c.status === 'missed' || snap.checkins.get(c.goal_id + '|' + c.checkin_date) === c.status + '|' + (c.note || '')) continue;
      const row = firstShown(`.rail-row[data-goal="${c.goal_id}"]`);
      const dots = row && row.querySelectorAll('.dot-strip .dot');
      out.push({ node: (dots && dots.length ? dots[dots.length - 1] : row) || goalNode(c.goal_id) || goalsNav(), fresh: false });
    }
    return out.filter((x) => x.node);
  }

  // A dot to something that is not a task row or a day (a page button in the sidebar): it lands and the button pulses.
  function landOnNode(node, origin, delay, mine) {
    const r = node.getBoundingClientRect();
    fly(origin, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, delay, mine).then((dot) => {
      if (!dot) return;
      fade(dot);
      node.animate([{ scale: '1' }, { scale: '1.12', offset: 0.4 }, { scale: '1' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
  }

  // Sends the dots: changed = the task days that are new or moved, from() = where they start.
  // toNav: when none of them is on screen, one dot goes to the Today or Calendar button instead (that is where it went).
  function deliver(changed, from, toNav, extra = []) {
    if ((!changed.length && !extra.length) || !from()) return false;
    const rows = [], days = new Map();
    for (const o of changed) {
      const row = rows.length < MAX_ROWS ? rowFor(o.id) : null;
      if (row) { rows.push(row); continue; }
      if (days.size < MAX_DAYS && !days.has(o.scheduled_date)) { const day = dayFor(o.scheduled_date); if (day) days.set(o.scheduled_date, day); }
    }
    let nav = null;
    // Goals, milestones, tasks and check-ins: a new one grows out of its dot; a changed one pulses when the dot lands.
    const seen = new Set(rows), others = [];
    for (const x of extra) { if (others.length >= MAX_EXTRA || !x.node || seen.has(x.node)) continue; seen.add(x.node); others.push(x); }
    if (!rows.length && !days.size && !others.length && toNav && changed.length) {
      const today = root.PlannerCore && typeof db !== 'undefined' ? root.PlannerCore.today(db.timezone) : null;
      const page = changed[0].scheduled_date === today ? 'today' : 'calendar';
      nav = Array.from(doc.querySelectorAll(`.main-nav [data-page="${page}"]`)).find((n) => n.getClientRects().length && inView(n.getBoundingClientRect())) || null;
    }
    if (!rows.length && !days.size && !nav && !others.length) return false;
    const mine = generation;
    // Nothing shows before its dot arrives; the first row is brought into sight if it is scrolled away.
    rows.forEach(hold);
    others.forEach((x) => { if (x.fresh) hold(x.node); });
    const first = rows[0] || (others[0] && others[0].node) || null;
    const launch = () => {
      const origin = from(); if (generation !== mine || !origin) { cancel(); return; }
      let n = 0;
      rows.forEach((row) => landOnRow(row, origin, STAGGER * n++, mine));
      days.forEach((day) => { if (day.isConnected && inView(day.getBoundingClientRect())) landOnDay(day, origin, STAGGER * n++, mine); });
      others.forEach((x) => { if (!x.node.isConnected) { release(x.node); return; } if (x.fresh) landOnRow(x.node, origin, STAGGER * n++, mine); else landOnNode(x.node, origin, STAGGER * n++, mine); });
      if (nav) landOnNode(nav, origin, 0, mine);
      // The orb gives a small push as the dots leave.
      if (origin.live) doc.querySelector('#orion .orion-wave')?.animate([{ scale: '1' }, { scale: '1.09', offset: 0.3 }, { scale: '1' }], { duration: 380, easing: 'ease-out' });
    };
    if (first) bringIntoView(first, mine).then((ok) => { if (ok) launch(); });
    else launch();
    // Whatever happens, nothing stays hidden.
    clearTimeout(safety);
    safety = setTimeout(() => { if (generation === mine) cancel(); }, SAFETY_MS + 1200);
    return true;
  }

  // Where the person last pressed (pointer, or Enter/Space on a focused control): their own changes start from there.
  let lastPress = null;
  doc.addEventListener('pointerdown', (e) => { lastPress = { x: e.clientX, y: e.clientY, at: performance.now() }; }, { capture: true, passive: true });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const r = doc.activeElement && doc.activeElement.getBoundingClientRect ? doc.activeElement.getBoundingClientRect() : null;
    if (r && r.width) lastPress = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() };
  }, { capture: true });
  const pressed = (maxAge) => (lastPress && performance.now() - lastPress.at < maxAge ? { x: lastPress.x, y: lastPress.y, live: false } : null);

  // Called by the planner before any change the person makes themselves (moving, rescheduling, adding). After the page is
  // redrawn, play() sends a dot from where they pressed to wherever each moved or new task now is.
  function watch() {
    if (!enabled() || typeof db === 'undefined' || !db.data) return null;
    const origin = pressed(20000);
    if (!origin) return null;
    const snap = snapshot();
    return {
      play() {
        if (!enabled()) return false;
        // Moved days, and the days of tasks that did not exist before. (Days the app fills in for old repeating tasks don't count.)
        const changed = db.data.task_occurrences.filter((o) => (snap.occ.has(o.id) ? snap.occ.get(o.id) !== o.scheduled_date : !snap.tasks.has(o.task_id)))
          .filter((o) => { try { return taskVisible(o); } catch { return true; } })
          .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
        return deliver(changed, () => origin, true, extras(snap));
      },
    };
  }

  // "+10": the points just earned rise from where the person pressed (or from Orion) and fly into the points counter.
  function points(amount, target) {
    if (!enabled() || !target || !(amount > 0) || !target.getClientRects().length) return false;
    const from = pressed(8000) || (root.OrionSpace && root.OrionSpace.origin()) || null;
    if (!from) return false;
    const r = target.getBoundingClientRect(), to = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const tag = doc.createElement('span'); tag.className = 'orion-fx-points'; tag.textContent = '+' + amount; stage().append(tag);
    const lift = { x: from.x, y: from.y - 34 };
    const frames = Array.from({ length: 31 }, (_, i) => {
      const t = i / 30;
      // First it pops up and hangs for a moment so it can be read, then it travels to the counter and shrinks into it.
      if (t <= 0.42) { const k = Math.min(1, t / 0.14); return { offset: t, transform: `translate(${from.x.toFixed(1)}px,${(from.y - 34 * k).toFixed(1)}px) translate(-50%,-50%) scale(${(0.6 + 0.6 * k).toFixed(3)})`, opacity: Math.min(1, t * 14) }; }
      const p = ease((t - 0.42) / 0.58);
      return { offset: t, transform: `translate(${(lift.x + (to.x - lift.x) * p).toFixed(1)}px,${(lift.y + (to.y - lift.y) * p).toFixed(1)}px) translate(-50%,-50%) scale(${(1.2 - 0.6 * p).toFixed(3)})`, opacity: 1 - 0.25 * p };
    });
    const flight = tag.animate(frames, { duration: 1250, easing: 'linear', fill: 'both' });
    flight.finished.then(() => { tag.remove(); if (target.isConnected) target.animate([{ scale: '1' }, { scale: '1.2', offset: 0.4 }, { scale: '1' }], { duration: 360, easing: 'cubic-bezier(.22,1,.36,1)' }); }, () => tag.remove());
    return true;
  }

  // Called before an assistant change is applied. Returns null when this change has nothing to animate (or motion is off);
  // otherwise { visible(date), play(result) }.
  function prepare(proposal) {
    if (!proposal || !enabled() || typeof db === 'undefined' || !db.data) return null;
    if (/^delete_/.test(String(proposal.action)) || proposal.action === 'undo_last') return null;
    const snap = snapshot();
    return {
      // Is that day already on screen (so there is no need to jump the calendar to it)?
      visible(date) { return ['today', 'calendar'].includes(ui.page) && Boolean(dayFor(date)); },
      // Called right after the page was redrawn with the saved change. Returns false when nothing was shown.
      play(result) {
        if (!enabled()) return false;
        // Task days: only the ones this change names, never something that merely happened to refresh at the same time.
        const ids = new Set(), taskIds = new Set();
        if (proposal.action === 'move_occurrence' || proposal.action === 'set_task_status') ids.add(proposal.target && proposal.target.occurrence_id);
        else if (proposal.action === 'bulk_change') (result?.entry?.after_state?.items || []).forEach((i) => ids.add(i.id));
        else (result?.entry?.after_state?.tasks || []).forEach((t) => taskIds.add(t.id));
        const changed = db.data.task_occurrences.filter((o) => (ids.has(o.id) && (snap.occ.get(o.id) !== o.scheduled_date || proposal.action === 'set_task_status')) || (taskIds.has(o.task_id) && !snap.occ.has(o.id)))
          .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
        return deliver(changed, () => (root.OrionSpace && root.OrionSpace.origin()) || null, false, extras(snap));
      },
    };
  }

  root.addEventListener('planner-motion-change', () => { if (!enabled()) cancel(); });
  // Confetti for a new rank: pieces burst from the points counter (or the top of the screen) in the rank's colours and
  // fall away. Purely decorative; nothing with Reduce motion.
  function confetti(fromNode, themeNode) {
    if (!enabled()) return false;
    const r = fromNode && fromNode.getClientRects().length ? fromNode.getBoundingClientRect() : null;
    const ox = r ? r.left + r.width / 2 : root.innerWidth / 2, oy = r ? r.top + r.height / 2 : 40;
    const style = getComputedStyle(themeNode || fromNode || doc.documentElement);
    const rank = style.getPropertyValue('--rank').trim() || '#f4c542', alt = style.getPropertyValue('--rank-2').trim() || rank;
    const colors = [rank, alt, token('--accent-fill', '#f4c542'), '#ffffff', token('--good', '#30d158')];
    const host = stage(), count = root.innerWidth < 700 ? 46 : 80;
    for (let i = 0; i < count; i++) {
      const bit = doc.createElement('span'); bit.className = 'orion-fx-confetti' + (i % 3 === 0 ? ' is-round' : '');
      bit.style.background = colors[i % colors.length];
      host.append(bit);
      // Mostly downward and toward the middle of the screen (the counter sits top right).
      const angle = Math.PI * (0.15 + Math.random() * 0.95) + (ox > root.innerWidth / 2 ? 0.25 : -0.25);
      const speed = 160 + Math.random() * 360, dx = Math.cos(angle) * speed, up = Math.sin(angle) * speed;
      const fall = 260 + Math.random() * 380, spin = (Math.random() - 0.5) * 900, life = 1300 + Math.random() * 900;
      bit.animate([
        { transform: `translate(${ox}px,${oy}px) rotate(0deg) scale(1)`, opacity: 1 },
        { transform: `translate(${ox + dx * 0.7}px,${oy + up * 0.55}px) rotate(${spin * 0.5}deg) scale(1)`, opacity: 1, offset: 0.35 },
        { transform: `translate(${ox + dx}px,${oy + up * 0.6 + fall}px) rotate(${spin}deg) scale(.8)`, opacity: 0 },
      ], { duration: life, delay: Math.random() * 120, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' }).finished.then(() => bit.remove(), () => bit.remove());
    }
    return true;
  }

  root.PlannerFx = { prepare, watch, points, confetti, cancel };
})(window);
