/* Orion's floating orb during a live voice session.
   - The orb drifts on its own to the emptiest part of the screen (the sides, the bottom, or the free space in the sidebar
     under the page list), so it never sits on what you are reading.
   - Mute and End do not travel with it: they stay in one fixed place in the top bar, where Talk to Orion was.
   - The caption (what Orion is saying) opens on whichever side of the orb is empty, so it does not cover the page either.
   - It moves only with a reason. Each time Orion starts to talk it checks where it is: on bare background it stays
     put; with something under it (the page scrolled or changed) it moves to an empty place. When asked to show
     something (pointAt(element)) it goes there, stays a few seconds, and returns to an empty place.
   - All of this movement can be turned off in Settings > Voice Assistant ("Orion moves around"); it then stays at the
     bottom of the screen (the fixed buttons and the caption placement stay).
   Only while the orb is floating (not docked in a dialog). No network, no planner data.
   Without this script the orb simply stays at the bottom centre with its buttons under it (the rules in style.css). */
(function (root) {
  'use strict';
  const doc = root.document;
  if (!doc || typeof doc.elementsFromPoint !== 'function') return;
  const COLS_WIDE = 6, COLS_NARROW = 3, ROWS = 5, SAMPLES = 4; // candidate spots, and sample points per side inside each
  const SETTLE_MS = 240;       // wait this long after the last scroll/resize/render
  const KEEP_BONUS = 14;       // a new spot must be clearly better than the current one (no jitter)
  const MARGIN = 10;
  const CAPTION_WIDTHS = [300, 220], CAPTION_HEIGHT = 92, CAPTION_WEIGHT = 0.6;
  const POINT_MS = 6500;       // how long the orb stays on something it is pointing at
  const ROAM_PREF = 'gp-orion-roam';
  let orb = null, wave = null, caption = null, controls = null;
  let timer = 0, current = null, pointing = 0, pointTimer = 0, talkTimer = 0;
  // On unless turned off in Settings (this device). Reduce motion also keeps it still.
  const roams = () => { try { return localStorage.getItem(ROAM_PREF) !== 'off'; } catch { return true; } };

  const reduced = () => (root.PlannerMotion ? !root.PlannerMotion.enabled() : doc.documentElement.classList.contains('reduce-motion'));
  const floating = () => Boolean(orb && orb.isConnected && orb.classList.contains('is-live') && !orb.classList.contains('is-docked'));
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  // Class changes only when something really changes (an observer below watches this attribute).
  function setClass(name, on) { if (orb.classList.contains(name) !== on) orb.classList.toggle(name, on); }

  // Is this point of the page visually empty? Empty = nothing but page background under it.
  const solid = new WeakMap();
  const TEXTY = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'IMG', 'SVG', 'CANVAS', 'H1', 'H2', 'H3', 'H4', 'P', 'SPAN', 'STRONG', 'SUMMARY', 'TD', 'TH', 'LI', 'SMALL', 'PATH']);
  function paints(node) {
    if (solid.has(node)) return solid.get(node);
    let result = TEXTY.has(node.tagName.toUpperCase());
    if (!result) {
      const style = getComputedStyle(node), bg = style.backgroundColor;
      result = Boolean(bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) || style.backgroundImage !== 'none' || style.boxShadow !== 'none';
    }
    solid.set(node, result); return result;
  }
  function occupied(x, y) {
    const stack = doc.elementsFromPoint(x, y);
    for (const node of stack) {
      if (orb.contains(node) || node.closest?.('.orion-fx')) continue;
      // The page shell and the sidebar's own background are empty space; anything painted above them is content.
      if (node === doc.documentElement || node === doc.body || node.id === 'planner' || node.classList.contains('workspace') || node.classList.contains('sidebar') || node.classList.contains('sidebar-bottom') || node.classList.contains('main-nav')) return false;
      if (paints(node)) return true;
    }
    return false;
  }
  // The share (0..1) of a box that has something under it.
  function coverage(x, y, w, h, nx, ny) {
    let hit = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (occupied(x + w * (i + 0.5) / nx, y + h * (j + 0.5) / ny)) hit++;
    return hit / (nx * ny);
  }

  // The part of the window the orb may use: below the top bar, above the phone tab bar, beside the open chat.
  // The sidebar (desktop) is allowed: the free space under the page list is a good place for the orb.
  function safeArea() {
    const vv = root.visualViewport; // what is really visible (it shrinks when a phone keyboard opens)
    const area = vv ? { left: vv.offsetLeft + MARGIN, top: vv.offsetTop + MARGIN, right: vv.offsetLeft + vv.width - MARGIN, bottom: vv.offsetTop + vv.height - MARGIN }
      : { left: MARGIN, top: MARGIN, right: root.innerWidth - MARGIN, bottom: root.innerHeight - MARGIN };
    const edge = (node, bars) => {
      if (!node || node.hidden) return;
      const r = node.getBoundingClientRect(); if (!r.width || !r.height) return;
      if (getComputedStyle(node).position === 'static') return;
      const wide = r.width > r.height;
      if (wide && r.top < root.innerHeight / 2) area.top = Math.max(area.top, r.bottom + MARGIN);
      else if (wide) area.bottom = Math.min(area.bottom, r.top - MARGIN);
      else if (bars) return;
      else if (r.left < root.innerWidth / 2) area.left = Math.max(area.left, r.right + MARGIN);
      else area.right = Math.min(area.right, r.left - MARGIN);
    };
    edge(doc.querySelector('.topbar'), true); edge(doc.querySelector('.sidebar'), true); edge(doc.getElementById('ai-panel'), false);
    return area;
  }

  // The orb is its canvas. The glow fades out toward the edge, so the part that matters is the middle 60%.
  function measure() { return { w: wave.offsetWidth, h: wave.offsetHeight }; }
  const core = (spot, size) => ({ x: spot.x + size.w * 0.2, y: spot.y + size.h * 0.2, w: size.w * 0.6, h: size.h * 0.6 });
  function home(area, size) { return { x: Math.round((area.left + area.right) / 2 - size.w / 2), y: Math.round(area.bottom - size.h + size.h * 0.12) }; }

  // Where the caption fits best around an orb at `spot`: above, below, right or left, wide or narrow.
  function captionFor(spot, size, area) {
    const c = core(spot, size), cx = c.x + c.w / 2, cy = c.y + c.h / 2, gap = 8;
    let best = null;
    for (const want of CAPTION_WIDTHS) {
      const w = Math.min(want, area.right - area.left);
      const options = [
        { side: 'above', x: cx - w / 2, y: c.y - gap - CAPTION_HEIGHT },
        { side: 'below', x: cx - w / 2, y: c.y + c.h + gap },
        { side: 'right', x: c.x + c.w + gap, y: cy - CAPTION_HEIGHT / 2 },
        { side: 'left', x: c.x - gap - w, y: cy - CAPTION_HEIGHT / 2 },
      ];
      for (const o of options) {
        const x = clamp(o.x, area.left, area.right - w), y = clamp(o.y, area.top, area.bottom - CAPTION_HEIGHT);
        // Pushed back onto the orb by the screen edge: not a real option.
        const overlap = Math.max(0, Math.min(x + w, c.x + c.w) - Math.max(x, c.x)) * Math.max(0, Math.min(y + CAPTION_HEIGHT, c.y + c.h) - Math.max(y, c.y));
        if (overlap > 400) continue;
        const cost = coverage(x, y, w, CAPTION_HEIGHT, 4, 2) + (o.side === 'above' ? 0 : 0.04) + (want === CAPTION_WIDTHS[0] ? 0 : 0.03);
        if (!best || cost < best.cost) best = { side: o.side, x: Math.round(x), y: Math.round(y), w: Math.round(w), cost, orbTop: c.y, orbBottom: c.y + c.h };
      }
    }
    return best;
  }

  function scoreSpot(x, y, size, area, base, far, bonus) {
    const c = core({ x, y }, size), cap = captionFor({ x, y }, size, area);
    let cost = coverage(c.x, c.y, c.w, c.h, SAMPLES, SAMPLES) * 100 + (cap ? cap.cost : 1) * 100 * CAPTION_WEIGHT + Math.hypot(x - base.x, y - base.y) / far * 9 - bonus;
    if (current && Math.abs(current.x - x) < 2 && Math.abs(current.y - y) < 2) cost -= KEEP_BONUS;
    return { x, y, cost, cap };
  }

  // Each time Orion talks: is the orb (and the caption beside it) on bare background? If so it stays exactly where it
  // is. If something is under it, it moves to the best empty place.
  function inWhitespace() {
    if (!current) return false;
    const size = measure(), area = safeArea(), k = core(current, size);
    if (k.x < area.left - 2 || k.y < area.top - 2 || k.x + k.w > area.right + 2 || k.y + k.h > area.bottom + 2) return false;
    if (coverage(k.x, k.y, k.w, k.h, SAMPLES, SAMPLES) > 0) return false;
    const cap = captionFor(current, size, area);
    if (cap) placeCaption(cap); // the caption still opens on the emptiest side
    return Boolean(cap) && cap.cost <= 0.2;
  }
  function onTalk() {
    talkTimer = 0;
    if (!floating() || pointing || !current) return;
    placeControls();
    if (!roams() || inWhitespace()) return;
    const spot = choose();
    if (spot && (Math.abs(spot.x - current.x) > 1 || Math.abs(spot.y - current.y) > 1)) apply(spot, false);
  }
  function scheduleTalk() { if (!talkTimer) talkTimer = setTimeout(onTalk, 200); }

  function choose() {
    const size = measure(); if (!size.w || !size.h) return null;
    const area = safeArea();
    // The canvas may hang over the edge by its faded margin, so the visible orb can sit right in a corner.
    const minX = area.left - size.w * 0.14, maxX = area.right - size.w * 0.86, minY = area.top - size.h * 0.14, maxY = area.bottom - size.h * 0.86;
    const base = home(area, size);
    if (maxX - minX < 40 || maxY - minY < 40) return { ...base, cost: 0, cap: captionFor(base, size, area) };
    const cols = root.innerWidth < 700 ? COLS_NARROW : COLS_WIDE, far = Math.hypot(maxX - minX, maxY - minY) || 1;
    let best = null;
    // Orion keeps to the sides and the bottom of the screen, never the middle of what you are reading.
    for (let c = 0; c < cols; c++) for (let r = 0; r < ROWS; r++) {
      const side = c === 0 || c === cols - 1, bottom = r === ROWS - 1;
      if (!side && !bottom) continue;
      const s = scoreSpot(Math.round(minX + (maxX - minX) * c / (cols - 1)), Math.round(minY + (maxY - minY) * r / (ROWS - 1)), size, area, base, far, bottom ? 4 : 0);
      if (!best || s.cost < best.cost) best = s;
    }
    // The spot it is in now also competes, so it stays put unless somewhere else is clearly emptier.
    if (current) {
      const x = clamp(current.x, minX, maxX), y = clamp(current.y, minY, maxY), s = scoreSpot(x, y, size, area, base, far, 0);
      if (x !== current.x || y !== current.y) s.cost -= KEEP_BONUS;
      if (s.cost <= best.cost) best = s;
    }
    return best;
  }

  // The buttons sit where Talk to Orion was: just left of the top bar's own buttons.
  function placeControls() {
    const actions = doc.querySelector('.topbar .actions'), bar = doc.querySelector('.topbar');
    if (!actions || !bar) return;
    const a = actions.getBoundingClientRect(), b = bar.getBoundingClientRect();
    if (!a.width || !b.height) return;
    const set = (name, value) => { if (orb.style.getPropertyValue(name) !== value) orb.style.setProperty(name, value); };
    set('--cr', Math.max(8, Math.round(root.innerWidth - a.left + 10)) + 'px');
    set('--ct', Math.round(b.top + b.height / 2) + 'px');
  }

  function placeCaption(cap) {
    if (!caption || !cap) return;
    const s = caption.style;
    s.left = cap.x + 'px'; s.width = 'max-content'; s.maxWidth = cap.w + 'px';
    // Above the orb the caption grows upward from its bottom edge; elsewhere it grows down from its top.
    if (cap.side === 'above') { s.top = 'auto'; s.bottom = Math.round(root.innerHeight - cap.orbTop + 8) + 'px'; }
    else if (cap.side === 'below') { s.bottom = 'auto'; s.top = Math.round(cap.orbBottom + 8) + 'px'; }
    else { s.bottom = 'auto'; s.top = cap.y + 'px'; }
  }
  function clearCaption() { if (caption) ['left', 'top', 'bottom', 'width', 'maxWidth'].forEach((k) => { caption.style[k] = ''; }); }

  function apply(spot, snap) {
    current = { x: spot.x, y: spot.y };
    const jump = snap || reduced();
    if (jump) setClass('orion-roam-snap', true);
    orb.style.setProperty('--ox', spot.x + 'px'); orb.style.setProperty('--oy', spot.y + 'px');
    setClass('orion-roam', true);
    placeControls();
    placeCaption(spot.cap || captionFor(spot, measure(), safeArea()));
    if (jump) { void wave.offsetWidth; setClass('orion-roam-snap', false); }
  }

  function place() {
    timer = 0;
    if (!floating()) { release(); return; }
    if (pointing) return; // it is showing something: it goes back to drifting when that is over
    const first = !current;
    if (first) {
      // Start exactly where the orb already is (bottom centre), then drift from there.
      setClass('orion-roam', true);
      apply(home(safeArea(), measure()), true);
    }
    if (!roams()) {
      // Movement turned off: it stays at the bottom centre (the buttons and the caption are still placed).
      const size = measure(), area = safeArea(), spot = home(area, size);
      apply({ ...spot, cap: captionFor(spot, size, area) }, true);
      return;
    }
    const spot = choose();
    if (spot && (Math.abs(spot.x - current.x) > 1 || Math.abs(spot.y - current.y) > 1)) apply(spot, false);
    else if (spot) { placeControls(); placeCaption(spot.cap); }
  }
  function release() {
    if (!orb || (!current && !orb.classList.contains('orion-roam'))) return; // already released: touch nothing
    current = null; pointing = 0; clearTimeout(pointTimer); clearTimeout(talkTimer); talkTimer = 0;
    ['orion-roam', 'orion-roam-snap', 'orion-pointing'].forEach((name) => setClass(name, false));
    ['--ox', '--oy', '--cr', '--ct'].forEach((name) => orb.style.removeProperty(name));
    clearCaption();
  }
  function schedule(delay) {
    if (!orb) return;
    clearTimeout(timer);
    timer = setTimeout(place, typeof delay === 'number' ? delay : SETTLE_MS);
  }

  // "Here it is": the orb goes to an element and stays for a few seconds, then drifts off again.
  // Returns false when the orb is not floating (nothing to move).
  // Where a box of w x h sits right beside rect r (right, else left, else below, else above), kept inside area.
  function beside(r, w, h, area) {
    const gap = 6, cy = r.top + r.height / 2 - h / 2, cx = r.left + r.width / 2 - w / 2;
    const options = [
      { x: r.right + gap, y: cy }, { x: r.left - gap - w, y: cy },
      { x: cx, y: r.bottom + gap }, { x: cx, y: r.top - gap - h },
    ];
    const fits = options.find((o) => o.x >= area.left && o.x + w <= area.right && o.y >= area.top && o.y + h <= area.bottom);
    const o = fits || options[0];
    return { x: Math.round(clamp(o.x, area.left, area.right - w)), y: Math.round(clamp(o.y, area.top, area.bottom - h)) };
  }

  // Typed chat has no floating orb, so a small copy of it travels to the thing, waits there, then fades away.
  let guide = null, guideAt = null, guideTimer = 0, guideRun = 0;
  function guideTo(node) {
    const r = node.getBoundingClientRect(); if (!r.width || !r.height) return false;
    const size = root.innerWidth < 700 ? 40 : 52, area = safeArea();
    const to = beside(r, size, size, { left: MARGIN, top: MARGIN, right: root.innerWidth - MARGIN, bottom: root.innerHeight - MARGIN });
    // It starts from Orion: the chat panel, the Ask Orion button or Talk to Orion.
    if (!guideAt) {
      const from = doc.querySelector('#ai-panel:not([hidden]) .ai-panel-header') || doc.getElementById('ai-toggle-button') || doc.querySelector('.orion-start');
      const f = from && from.getBoundingClientRect();
      guideAt = f && f.width ? { x: f.left + f.width / 2 - size / 2, y: f.top + f.height / 2 - size / 2 } : { x: (area.left + area.right) / 2, y: area.bottom - size };
    }
    if (!guide) { guide = doc.createElement('span'); guide.className = 'orion-guide'; guide.setAttribute('aria-hidden', 'true'); }
    const host = Array.from(doc.querySelectorAll('dialog[open]')).pop() || doc.body; // above an open window too
    if (guide.parentElement !== host) host.append(guide);
    guide.style.width = guide.style.height = size + 'px';
    const mine = ++guideRun, from = guideAt;
    guideAt = to;
    guide.getAnimations().forEach((x) => x.cancel());
    const travel = reduced() ? 0 : 800;
    guide.animate([
      { transform: `translate(${from.x}px,${from.y}px) scale(.6)`, opacity: 0.4 },
      { transform: `translate(${(from.x + to.x) / 2}px,${Math.min(from.y, to.y) - 40}px) scale(1.05)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${to.x}px,${to.y}px) scale(1)`, opacity: 1 },
    ], { duration: travel, easing: 'cubic-bezier(.45,.05,.2,1)', fill: 'forwards' });
    clearTimeout(guideTimer);
    guideTimer = setTimeout(() => {
      if (guideRun !== mine || !guide) return;
      const g = guide;
      g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).finished.then(() => { if (guideRun === mine) { g.remove(); guide = null; guideAt = null; } }, () => {});
    }, POINT_MS + travel);
    return true;
  }

  // "Here it is": the orb goes right beside the thing and stays a few seconds, then returns to an empty place.
  // In typed chat (no floating orb) a small copy of the orb does the same. Off in Settings: nothing moves (the thing is
  // still outlined on the page). Returns true when something moved.
  function pointAt(node) {
    if (!roams() || !node || !node.getBoundingClientRect) return false;
    if (!floating()) return guideTo(node);
    if (!current) place();
    const r = node.getBoundingClientRect(), size = measure(), area = safeArea();
    if (!r.width || !r.height || !size.w) return false;
    // The visible orb is the middle of its canvas: place that middle beside the thing, then work back to the canvas.
    const coreW = size.w * 0.6, coreH = size.h * 0.6;
    const spotCore = beside(r, coreW, coreH, area);
    const spot = { x: Math.round(spotCore.x - size.w * 0.2), y: Math.round(spotCore.y - size.h * 0.2) };
    const mine = ++pointing;
    clearTimeout(timer); clearTimeout(pointTimer);
    setClass('orion-pointing', true);
    apply({ ...spot, cap: captionFor(spot, size, area) }, false);
    pointTimer = setTimeout(() => { if (pointing !== mine) return; pointing = 0; setClass('orion-pointing', false); schedule(0); }, POINT_MS);
    return true;
  }

  function attach() {
    orb = doc.getElementById('orion');
    if (!orb) return false;
    wave = orb.querySelector('.orion-wave'); caption = orb.querySelector('.orion-caption'); controls = orb.querySelector('.orion-controls');
    if (!wave) { orb = null; return false; }
    // Position the call buttons before the first paint after undocking. A
    // delayed first placement flashes them at the bottom of the workspace.
    new MutationObserver(() => {
      if (!floating()) { clearTimeout(timer); release(); }
      else if (!current) place();
    }).observe(orb, { attributes: true, attributeFilter: ['class'] });
    // Scrolling and page changes do not move it by themselves: it checks its place the next time it talks.
    // A resize (a phone turning, a scrollbar appearing) only moves it when it would otherwise be off the screen.
    const resized = () => {
      if (!floating()) return;
      placeControls();
      if (!current) { schedule(); return; }
      const size = measure(), area = safeArea(), k = core(current, size);
      if (k.x < area.left - 2 || k.y < area.top - 2 || k.x + k.w > area.right + 2 || k.y + k.h > area.bottom + 2) schedule();
    };
    root.addEventListener('resize', resized, { passive: true });
    root.visualViewport?.addEventListener?.('resize', resized, { passive: true });
    // The top bar's buttons change width (the chat opening, a phone turning): the fixed buttons follow.
    const actions = doc.querySelector('.topbar .actions');
    if (actions && typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => { if (floating() && current) placeControls(); });
      observer.observe(actions);
      observer.observe(actions.parentElement);
    }
    root.addEventListener('planner-motion-change', () => { if (floating()) schedule(0); });
    root.addEventListener('orion-roam-change', () => { if (floating()) schedule(0); });
    // Orion starts to talk (its state, or the first words of a caption): check the orb's place.
    let wasSpeaking = false, hadCaption = false;
    new MutationObserver(() => { const now = orb.dataset.state === 'speaking'; if (now && !wasSpeaking && floating()) scheduleTalk(); wasSpeaking = now; }).observe(orb, { attributes: true, attributeFilter: ['data-state'] });
    if (caption) new MutationObserver(() => { const now = caption.classList.contains('is-shown'); if (now && !hadCaption && floating()) scheduleTalk(); hadCaption = now; }).observe(caption, { attributes: true, attributeFilter: ['class'] });
    if (floating()) schedule(60);
    return true;
  }
  // voice.js builds #orion when it loads; if it has not yet, look once more when the planner is ready.
  if (!attach()) root.addEventListener('planner-ready', () => { attach(); }, { once: true });

  // Where things that "come from Orion" start: the middle of the orb while live, else the Talk to Orion button, else the chat.
  function origin() {
    const live = orb && orb.classList.contains('is-live');
    const pick = live ? wave : (doc.querySelector('.orion-start') || doc.getElementById('ai-toggle-button') || doc.getElementById('ai-send-button'));
    const r = pick && pick.getBoundingClientRect();
    if (!r || !r.width || !r.height) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, live: Boolean(live) };
  }
  root.OrionSpace = { place: () => schedule(0), pointAt, origin, get roams() { return roams(); }, get spot() { return current ? { x: current.x, y: current.y } : null; }, get floating() { return floating(); } };
})(window);
