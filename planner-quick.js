/* Quick add and search: one text line, opened by PlannerQuick.open() or the N and / keys.
   Pure parts (parse, search, shouldHandle) work without a browser and are tested in tests/quick.test.cjs.
   Dates are plain YYYY-MM-DD strings handled by PlannerCore; no local-time Date parsing. */
(function (root) {
  'use strict';
  const PC = () => root.PlannerCore;
  const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2, wednesday: 3, weds: 3, wed: 3, thursday: 4, thurs: 4, thur: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
  // Short forms that are also ordinary words: they count as a date only in clear company.
  const SOFT = { sun: 1, sat: 1, wed: 1 };
  const MONTHS = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
  const DANGLING = ['on', 'at', 'by', 'from', 'until'];

  // ---------- date helpers (PlannerCore only) ----------
  const dow = d => new Date(PC().parseDate(d)).getUTCDay();
  const pad = (n, w) => String(n).padStart(w, '0');
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  function monthDay(m, d, today) {
    // The next real calendar date on or after today with this month and day (passed dates roll to next year; Feb 29 waits for a leap year).
    if (!(m >= 1 && m <= 12 && d >= 1)) return null;
    const y0 = Number(today.slice(0, 4));
    for (let y = y0; y <= y0 + 8; y++) {
      if (d > dim(y, m)) continue;
      const s = `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
      if (s >= today) return s;
    }
    return null;
  }
  const nextWeekday = (today, wd) => PC().addDays(today, (wd - dow(today) + 7) % 7);
  function firstOnOrAfter(date, days) { for (let i = 0; i < 7; i++) { const d = PC().addDays(date, i); if (days.includes(dow(d))) return d; } return date; }
  function timeText(t) { if (!t) return 'All day'; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m, 2)} ${h >= 12 ? 'PM' : 'AM'}`; }
  function dayText(date, today) {
    const C = PC();
    if (date === today) return 'Today';
    if (date === C.addDays(today, 1)) return 'Tomorrow';
    return C.dateLabel(date, { weekday: 'short', ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) });
  }
  function repeatSentence(p) {
    if (p.recurrence_type === 'daily') return 'Repeats daily.';
    if (p.recurrence_type === 'every_n_days') return `Repeats every ${p.interval_days} days.`;
    if (p.recurrence_type === 'weekly') {
      const d = [...(p.days_of_week || [])].sort((a, b) => a - b).join('');
      if (d === '12345') return 'Repeats on weekdays.';
      if (d === '06') return 'Repeats on weekends.';
      return 'Repeats every ' + [...(p.days_of_week || [])].sort((a, b) => a - b).map(x => WEEK[x]).join(', ') + '.';
    }
    return '';
  }

  // ---------- parse ----------
  function tokenize(text) {
    const out = [], re = /\S+/g; let m;
    while ((m = re.exec(text))) out.push({ raw: m[0], norm: m[0].toLowerCase().replace(/[,;.!?]+$/, ''), from: m.index, to: m.index + m[0].length });
    return out;
  }
  function parse(text, opts) {
    opts = opts || {};
    text = String(text == null ? '' : text);
    const C = PC();
    const today = opts.today || C.today(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const goals = (opts.goals || []).filter(g => !g.status || g.status === 'active');
    const ignore = opts.ignore || [];
    const toks = tokenize(text), n = toks.length, used = new Array(n).fill(false), back = new Array(n).fill(false);
    const norm = j => (j >= 0 && j < n ? toks[j].norm : '');
    const free = j => j >= 0 && j < n && !used[j];
    const found = {};
    const tokens = [];

    // Runs one kind of matcher, left to right. The first match decides; a match the person removed stays plain title text.
    function scan(kind, matcher) {
      for (let i = 0; i < n; i++) {
        if (used[i]) continue;
        const m = matcher(i);
        if (!m) continue;
        let a = i; const b = i + m.len - 1;
        if (m.prefix && free(a - 1) && m.prefix.includes(norm(a - 1))) a--;
        const key = toks.slice(a, b + 1).map(t => t.raw).join(' ').toLowerCase();
        for (let k = a; k <= b; k++) used[k] = true;
        if (ignore.some(x => x.kind === kind && x.text === key)) { for (let k = a; k <= b; k++) back[k] = true; return; }
        found[kind] = m;
        tokens.push({ kind, text: text.slice(toks[a].from, toks[b].to), key, from: toks[a].from, to: toks[b].to, label: m.label });
        return;
      }
    }

    // repeat
    scan('repeat', i => {
      const t = norm(i);
      if (t === 'daily' || t === 'everyday') return { len: 1, type: 'daily', label: 'Every day' };
      if (t === 'weekdays') return { len: 1, type: 'weekly', days: [1, 2, 3, 4, 5], label: 'Weekdays' };
      if (t === 'weekends') return { len: 1, type: 'weekly', days: [0, 6], label: 'Weekends' };
      if (t === 'weekly') return { len: 1, type: 'weekly', same: true, label: 'Every week' };
      if (t !== 'every') return null;
      const a = norm(i + 1), b = norm(i + 2);
      if (a === 'day' && free(i + 1)) return { len: 2, type: 'daily', label: 'Every day' };
      if (a === 'other' && b === 'day' && free(i + 1) && free(i + 2)) return { len: 3, type: 'every_n_days', interval: 2, label: 'Every 2 days' };
      if (/^\d{1,3}$/.test(a) && (b === 'days' || b === 'day') && free(i + 1) && free(i + 2)) {
        const k = Number(a);
        if (k === 1) return { len: 3, type: 'daily', label: 'Every day' };
        if (k >= 2) return { len: 3, type: 'every_n_days', interval: k, label: `Every ${k} days` };
        return null;
      }
      if ((a === 'weekday' || a === 'weekdays') && free(i + 1)) return { len: 2, type: 'weekly', days: [1, 2, 3, 4, 5], label: 'Weekdays' };
      if ((a === 'weekend' || a === 'weekends') && free(i + 1)) return { len: 2, type: 'weekly', days: [0, 6], label: 'Weekends' };
      if (a === 'week' && free(i + 1)) return { len: 2, type: 'weekly', same: true, label: 'Every week' };
      const days = []; let last = i, j = i + 1;
      while (free(j)) {
        const w = norm(j);
        if (Object.prototype.hasOwnProperty.call(DAYS, w)) { if (!days.includes(DAYS[w])) days.push(DAYS[w]); last = j; j++; continue; }
        if (w === 'and' || w === '&' || w === 'or') { j++; continue; }
        break;
      }
      if (!days.length) return null;
      days.sort((x, y) => x - y);
      if (days.length === 7) return { len: last - i + 1, type: 'daily', label: 'Every day' };
      return { len: last - i + 1, type: 'weekly', days, label: 'Every ' + days.map(x => WEEK[x]).join(', ') };
    });

    // goal: "#" and the start of an active goal's name
    scan('goal', i => {
      const r = toks[i].raw;
      if (r.length < 2 || r[0] !== '#') return null;
      const q = r.slice(1).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!q) return null;
      // The start of the whole name ranks first, then the start of any word in it; shorter names win ties.
      const cand = [];
      goals.forEach(x => {
        const full = String(x.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const wordStart = String(x.title || '').toLowerCase().split(/[^a-z0-9]+/).some(w => w && w.startsWith(q));
        if (full.startsWith(q)) cand.push({ g: x, rank: full === q ? 0 : 1, k: full });
        else if (wordStart) cand.push({ g: x, rank: 2, k: full });
      });
      if (!cand.length) return null;
      cand.sort((x, y) => x.rank - y.rank || x.k.length - y.k.length);
      return { len: 1, goal: cand[0].g, label: cand[0].g.title };
    });

    // time
    scan('time', i => {
      const t = norm(i);
      let h, min = 0, len = 1, m;
      if (t === 'noon') return { len: 1, time: '12:00', label: timeText('12:00'), prefix: ['at'] };
      if ((m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/.exec(t))) {
        h = Number(m[1]); min = m[2] ? Number(m[2]) : 0;
        if (h < 1 || h > 12 || min > 59) return null;
        if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0;
      } else if ((m = /^(\d{1,2})(?::(\d{2}))$/.exec(t))) {
        h = Number(m[1]); min = Number(m[2]);
        const mer = free(i + 1) && (norm(i + 1) === 'am' || norm(i + 1) === 'pm') ? norm(i + 1) : '';
        if (min > 59) return null;
        if (mer) {
          if (h < 1 || h > 12) return null;
          if (mer === 'pm' && h < 12) h += 12; if (mer === 'am' && h === 12) h = 0; len = 2;
        } else if (m[1].length === 2 && h <= 23) { /* 24-hour time such as 19:00 */ } else return null;
      } else if ((m = /^(\d{1,2})$/.exec(t)) && free(i + 1) && (norm(i + 1) === 'am' || norm(i + 1) === 'pm')) {
        h = Number(m[1]);
        if (h < 1 || h > 12) return null;
        if (norm(i + 1) === 'pm' && h < 12) h += 12; if (norm(i + 1) === 'am' && h === 12) h = 0; len = 2;
      } else return null;
      const v = `${pad(h, 2)}:${pad(min, 2)}`;
      return { len, time: v, label: timeText(v), prefix: ['at'] };
    });

    // date
    const hit = (len, date, extra) => ({ len, date, label: dayText(date, today), ...extra });
    // A written year is part of the date, never leftover title text. Invalid
    // complete dates must not silently roll forward or become today's task.
    function calendarDate(i, len, month, day, year, prefix = ['on', 'by', 'due']) {
      if (!year && free(i + len) && /^\d{4}$/.test(norm(i + len))) {
        year = norm(i + len);
        len++;
      }
      if (!year) {
        const date = monthDay(month, day, today);
        return date ? hit(len, date, { prefix }) : null;
      }
      const date = [year, pad(month, 2), pad(day, 2)].join('-');
      try {
        C.parseDate(date);
        if (Number(year) > 0) return hit(len, date, { prefix });
      } catch { /* keep the invalid date visible so it can be fixed or removed */ }
      return { len, prefix, invalid: true, label: 'Invalid date' };
    }
    scan('date', i => {
      const t = norm(i), mm = Object.prototype.hasOwnProperty.call(MONTHS, t) ? MONTHS[t] : 0;
      let m;
      if (t === 'today') return hit(1, today);
      if (t === 'tonight') return hit(1, today);
      if (t === 'tomorrow' || t === 'tmrw' || t === 'tmr') return hit(1, C.addDays(today, 1));
      if (t === 'next' && free(i + 1) && Object.prototype.hasOwnProperty.call(DAYS, norm(i + 1))) {
        let d = nextWeekday(today, DAYS[norm(i + 1)]);
        if (C.weekStart(d) === C.weekStart(today)) d = C.addDays(d, 7);
        return hit(2, d);
      }
      if (Object.prototype.hasOwnProperty.call(DAYS, t)) {
        const pre = free(i - 1) && ['on', 'this'].includes(norm(i - 1));
        if (SOFT[t] && !pre && i !== n - 1 && !(i + 1 < n && used[i + 1])) return null;
        return hit(1, nextWeekday(today, DAYS[t]), { prefix: ['on', 'this'] });
      }
      if (mm && free(i + 1) && (m = /^(\d{1,2})(?:st|nd|rd|th)?(?:,(\d{4}))?$/.exec(norm(i + 1)))) {
        return calendarDate(i, 2, mm, Number(m[1]), m[2]);
      }
      if ((m = /^(\d{1,2})(st|nd|rd|th)?$/.exec(t)) && free(i + 1) && Object.prototype.hasOwnProperty.call(MONTHS, norm(i + 1))
          && (m[2] || (free(i + 2) && /^\d{4}$/.test(norm(i + 2))))) {
        return calendarDate(i, 2, MONTHS[norm(i + 1)], Number(m[1]));
      }
      if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) return calendarDate(i, 1, Number(m[2]), Number(m[3]), m[1]);
      if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) return calendarDate(i, 1, Number(m[1]), Number(m[2]), m[3]);
      if ((m = /^(\d{1,2})\/(\d{1,2})$/.exec(t))) {
        if (free(i + 1) && /^\d{4}$/.test(norm(i + 1))) return calendarDate(i, 1, Number(m[1]), Number(m[2]));
        const d = monthDay(Number(m[1]), Number(m[2]), today);
        if (!d) return null;
        // "1/2 cup", "pages 10/12": a bare fraction is only a date when it ends the thought and is not far away.
        const before = i > 0 ? norm(i - 1) : '', after = i + 1 < toks.length ? norm(i + 1) : '';
        const led = /^(on|by|due|before|until)$/.test(before);
        const counted = /^(pages?|pp?|ch|chapters?|problems?|exercises?|questions?|parts?|steps?|scale|ratio)$/.test(before);
        if (!led && (counted || (after && !/^(\d|at$|every$|noon$|#)/.test(after)) || d > C.addDays(today, 120))) return null;
        return hit(1, d, { prefix: ['on', 'by', 'due'] });
      }
      if (t === 'in' && free(i + 1) && free(i + 2) && /^\d{1,3}$/.test(norm(i + 1)) && /^(days?|weeks?)$/.test(norm(i + 2))) {
        const k = Number(norm(i + 1));
        if (k < 1) return null;
        return hit(3, C.addDays(today, /^week/.test(norm(i + 2)) ? k * 7 : k));
      }
      return null;
    });

    // Assemble the task fields.
    const rep = found.repeat || null;
    let start = found.date?.date || today;
    const out = { recurrence_type: 'once', interval_days: null, days_of_week: null };
    if (found.date?.invalid) out.dateError = 'Check the date, or remove it to keep it in the title.';
    if (rep) {
      out.recurrence_type = rep.type;
      if (rep.type === 'every_n_days') out.interval_days = rep.interval;
      if (rep.type === 'weekly') {
        out.days_of_week = rep.same ? [dow(start)] : rep.days.slice();
        start = firstOnOrAfter(start, out.days_of_week);
      }
    }
    const goal = found.goal ? found.goal.goal : (goals.find(g => g.id === opts.lastGoalId) || goals[0] || null);

    // Title: what was not understood, tidied. A dangling "on", "at", "by" next to a removed piece goes too.
    const kept = [];
    for (let i = 0; i < n; i++) if (!used[i] || back[i]) kept.push(i);
    const words = kept.map(i => toks[i].raw);
    let title = words.join(' ').replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '');
    for (;;) {
      const parts = title.split(' '), last = parts[parts.length - 1].toLowerCase().replace(/[,;.!?]+$/, '');
      if (parts.length && tokens.length && DANGLING.includes(last)) { parts.pop(); title = parts.join(' ').replace(/[\s,;:–—-]+$/g, ''); } else break;
    }
    title = title.replace(/^./u, c => c.toUpperCase());
    tokens.sort((a, b) => a.from - b.from);
    return { title, start_date: start, scheduled_time: found.time ? found.time.time : null, ...out, goal_id: goal ? goal.id : null, tokens };
  }

  // ---------- search ----------
  // Search is read-only. A far-off start or a long repeat interval can fall
  // beyond the days already generated. Never invent a second occurrence for
  // a sequence number that was moved, skipped or completed.
  function projectedDate(task, rows, data) {
    if (!task.start_date || !task.recurrence_type || (task.recurrence_type === 'once' && rows.length)) return null;
    if (task.end_date && task.end_date < data.today) return null;
    const C = PC(), used = new Set(rows.map(row => row.sequence_number));
    const from = data.through || C.addDays(data.today, 60);
    const base = task.start_date > from ? task.start_date : from;
    const step = task.recurrence_type === 'every_n_days' ? task.interval_days : 7;
    const through = task.recurrence_type === 'once' ? task.start_date : C.addDays(base, step);
    const next = C.recurrence(task, through).find(day =>
      day.scheduled_date >= data.today && !used.has(day.sequence_number) &&
      (!data.visible || data.visible({ ...day, task_id: task.id, status: 'pending' })));
    return next?.scheduled_date || null;
  }
  function taskResult(t, data) {
    const goal = (data.goals || []).find(g => g.id === t.goal_id);
    const active = t.status === 'active' && goal?.status === 'active';
    const rows = (data.occurrences || []).filter(o => o.task_id === t.id);
    const open = rows.filter(o => o.status === 'pending' && o.scheduled_date >= data.today && (!data.visible || data.visible(o)))
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || String(a.scheduled_time || '').localeCompare(String(b.scheduled_time || '')))[0];
    const date = open?.scheduled_date || (active ? projectedDate(t, rows, data) : null);
    return { type: 'task', id: t.id, title: t.title, goal_id: t.goal_id, goalTitle: goal?.title || '', current: active && Boolean(date), occurrence: open || null, date };
  }
  // data: { tasks, goals, occurrences, today, visible(occ) }. Title must contain every word; current items first.
  function search(text, data, limit) {
    const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits = t => words.every(w => String(t).toLowerCase().includes(w));
    const items = [];
    for (const t of data.tasks || []) if (hits(t.title)) items.push(taskResult(t, data));
    (data.goals || []).forEach(g => { if (hits(g.title)) items.push({ type: 'goal', id: g.id, title: g.title, current: g.status === 'active', date: null }); });
    const order = x => (x.current ? 0 : 2) + (x.type === 'task' ? 0 : 1);
    items.sort((a, b) => order(a) - order(b) || String(a.date || '9').localeCompare(String(b.date || '9')) || a.title.localeCompare(b.title));
    return items.slice(0, limit || 6);
  }

  // ---------- shortcut guard ----------
  const KEYS = ['n', '/', 't', '1', '2', '3', '?', 'arrowleft', 'arrowright'];
  const SEL_ORION = '#ai-panel, #ai-review-dialog, #orion';
  const SEL_ARROWS = '[role="tablist"], [role="radiogroup"], [role="listbox"], [role="menu"], [role="menubar"], [role="slider"], [role="spinbutton"], [role="grid"], [role="treegrid"], [role="tree"], [role="combobox"], .segmented, .action-menu[open]';
  const SEL_EDIT = '[contenteditable]:not([contenteditable="false"])';
  function isTyping(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable === true) return true;
    return Boolean(el.closest && el.closest(SEL_EDIT));
  }
  // true when the key press should be handled. env: { ready, busy, dialogOpen, live, page, els }.
  function shouldHandle(e, env) {
    const key = String(e.key || '').toLowerCase();
    if (!KEYS.includes(key)) return false;
    if (e.defaultPrevented || e.isComposing || e.repeat) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.shiftKey && e.key !== '?') return false;
    if (!env || !env.ready || env.busy || env.dialogOpen || env.live) return false;
    const arrow = key === 'arrowleft' || key === 'arrowright';
    if ((arrow || key === '1' || key === '2' || key === '3') && env.page !== 'today' && env.page !== 'calendar') return false;
    for (const el of env.els || []) {
      if (!el) continue;
      if (isTyping(el)) return false;
      if (el.closest && el.closest(SEL_ORION)) return false;
      if (arrow && el.closest && el.closest(SEL_ARROWS)) return false;
    }
    return true;
  }

  // ---------- browser part ----------
  const hasDoc = typeof document !== 'undefined' && document && typeof document.createElement === 'function';
  // app.js is a classic script: its top-level bindings are reachable by bare name (not on window), so each is guarded here.
  const GLOBALS = {
    db: () => (typeof db !== 'undefined' ? db : undefined), ui: () => (typeof ui !== 'undefined' ? ui : undefined), C: () => (typeof C !== 'undefined' ? C : undefined),
    change: () => (typeof change !== 'undefined' ? change : undefined), status: () => (typeof status !== 'undefined' ? status : undefined),
    taskVisible: () => (typeof taskVisible !== 'undefined' ? taskVisible : undefined), setPage: () => (typeof setPage !== 'undefined' ? setPage : undefined),
    horizon: () => (typeof horizon === 'function' ? horizon : undefined),
    navigate: () => (typeof navigate !== 'undefined' ? navigate : undefined), openGoal: () => (typeof openGoal !== 'undefined' ? openGoal : undefined),
    goalDialog: () => (typeof goalDialog !== 'undefined' ? goalDialog : undefined), quickTask: () => (typeof quickTask !== 'undefined' ? quickTask : undefined),
    icon: () => (typeof icon !== 'undefined' ? icon : undefined), initialized: () => (typeof initialized !== 'undefined' ? initialized : undefined),
    PlannerMotion: () => (typeof PlannerMotion !== 'undefined' ? PlannerMotion : undefined),
  };
  const g = name => { try { return GLOBALS[name](); } catch { return undefined; } };
  const app = () => ({ db: g('db'), ui: g('ui'), C: g('C') });
  function h(tag, cls, text) { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; }
  const st = { dlg: null, input: null, chips: null, list: null, hint: null, err: null, live: null, add: null, more: null, opener: null, ignore: [], override: null, active: 0, opts: [], saving: false, p: null, lastLive: '', swallowEnter: 0, skipFocus: false, vv: null, help: null };

  function activeGoals() { const { db } = app(); return db && db.data ? db.data.goals.filter(x => x.status === 'active') : []; }
  function lastGoal() { try { return localStorage.getItem('gp-last-goal'); } catch { return null; } }
  function todayStr() { const { db } = app(); return PC().today(db ? db.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone); }
  function searchContext() {
    const { db } = app();
    return { tasks: db.data.tasks, goals: db.data.goals, occurrences: db.data.task_occurrences,
      today: todayStr(), through: g('horizon')?.(), visible: g('taskVisible') };
  }
  function currentParse() {
    const goals = activeGoals(), text = st.input.value;
    const p = parse(text, { today: todayStr(), goals, lastGoalId: lastGoal(), ignore: st.ignore });
    if (!p.tokens.some(t => t.kind === 'goal') && st.override && goals.some(x => x.id === st.override)) p.goal_id = st.override;
    return p;
  }

  function build() {
    const d = h('dialog', 'quick-dialog'); d.id = 'quick-dialog'; d.setAttribute('aria-labelledby', 'qk-title');
    const head = h('header', 'qk-head'), title = h('h2', '', 'Add or Find'); title.id = 'qk-title';
    const close = h('button', 'icon-button'); close.type = 'button'; close.setAttribute('aria-label', 'Close');
    const ic = g('icon'); if (typeof ic === 'function') close.append(ic('x')); else close.textContent = '×';
    close.onclick = () => { if (!st.saving) d.close(); };
    head.append(title, close);
    const label = h('label', 'qk-sr', 'Task to add, or words to search for'); label.htmlFor = 'qk-input';
    const input = h('input', 'qk-input'); input.id = 'qk-input'; input.type = 'text'; input.maxLength = 300; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('autocapitalize', 'sentences'); input.setAttribute('enterkeyhint', 'done');
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', 'qk-list'); input.setAttribute('aria-expanded', 'false');
    input.placeholder = 'Read ch 4 every Tue 7pm';
    const chips = h('div', 'qk-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'What was understood'); chips.hidden = true;
    const hint = h('p', 'qk-hint', 'Type a task to add it. Dates, times and repeats like “tomorrow 3pm” or “every Tue” are picked up. Add #goal to choose a goal. The same words search your tasks and goals.');
    const list = h('ul', 'qk-list'); list.id = 'qk-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Add or open'); list.hidden = true;
    const err = h('p', 'qk-error'); err.setAttribute('role', 'alert');
    const live = h('p', 'qk-sr'); live.setAttribute('aria-live', 'polite');
    const foot = h('div', 'qk-foot');
    const more = h('button', '', 'More Options'); more.type = 'button';
    const add = h('button', 'primary', 'Add Task'); add.type = 'button';
    foot.append(more, add);
    d.append(head, label, input, chips, hint, list, err, live, foot);
    document.body.append(d);
    Object.assign(st, { dlg: d, title, close, label, input, chips, list, hint, helpText: hint.textContent, err, live, add, more, foot });
    input.addEventListener('input', () => { st.err.textContent = ''; if (!input.value) { st.ignore = []; st.override = null; } st.active = 0; update(); });
    input.addEventListener('keydown', onInputKey);
    add.onclick = () => { st.active = 0; save(); };
    more.onclick = moreOptions;
    list.addEventListener('mousedown', e => e.preventDefault());
    list.addEventListener('click', e => { const li = e.target.closest && e.target.closest('[role="option"]'); if (li) activate(Number(li.dataset.index)); });
    let down = null;
    d.addEventListener('mousedown', e => { down = e.target; });
    d.addEventListener('click', e => { if (e.target === d && down === d && !st.saving) d.close(); });
    d.addEventListener('cancel', e => { if (st.saving) e.preventDefault(); });
    d.addEventListener('close', onClose);
  }

  function onInputKey(e) {
    if (e.isComposing) return;
    const last = st.opts.length - 1;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (last >= 0) { st.active = st.active >= last ? 0 : st.active + 1; paintActive(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (last >= 0) { st.active = st.active <= 0 ? last : st.active - 1; paintActive(); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) activate(st.active); }
  }
  function paintActive() {
    const opts = st.list.children;
    for (let i = 0; i < opts.length; i++) opts[i].setAttribute('aria-selected', String(i === st.active));
    const cur = opts[st.active];
    if (cur) { st.input.setAttribute('aria-activedescendant', cur.id); if (cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' }); } else st.input.removeAttribute('aria-activedescendant');
  }

  function chip(kind, label, removeLabel, onRemove) {
    const c = h('span', 'qk-chip qk-' + kind);
    c.append(h('span', 'qk-chip-text', label));
    if (onRemove) {
      const b = h('button', 'qk-chip-x'); b.type = 'button'; b.setAttribute('aria-label', removeLabel); b.title = removeLabel;
      b.append(h('span', '', '×')); b.firstChild.setAttribute('aria-hidden', 'true');
      b.onclick = () => onRemove();
      c.append(b);
    }
    return c;
  }
  const KIND = { date: 'date', time: 'time', repeat: 'repeat', goal: 'goal' };

  function update() {
    const text = st.input.value, trimmed = text.trim();
    const p = st.p = currentParse();
    const goals = activeGoals();
    const canAdd = goals.length > 0;
    st.err.textContent = canAdd && p.dateError || '';
    // chips
    st.chips.replaceChildren();
    st.chips.hidden = !trimmed || !canAdd;
    if (trimmed && canAdd) {
      ['date', 'time', 'repeat'].forEach(kind => {
        const t = p.tokens.find(x => x.kind === kind);
        if (t) st.chips.append(chip(kind, t.label, `Remove ${KIND[kind]}: ${t.label}`, () => { st.ignore.push({ kind, text: t.key }); update(); st.input.focus(); }));
      });
      const tag = p.tokens.find(x => x.kind === 'goal');
      const wrap = h('span', 'qk-chip qk-goal');
      const sel = h('select', 'qk-goal-select'); sel.setAttribute('aria-label', 'Goal');
      goals.forEach(x => { const o = h('option', '', x.title); o.value = x.id; sel.append(o); });
      sel.value = p.goal_id || '';
      sel.onchange = () => {
        st.override = sel.value;
        if (tag) { const v = st.input.value; st.input.value = (v.slice(0, tag.from) + v.slice(tag.to)).replace(/\s{2,}/g, ' ').replace(/^\s+/, ''); }
        update(); st.input.focus();
      };
      wrap.append(sel);
      if (tag) {
        const b = h('button', 'qk-chip-x'); b.type = 'button'; b.setAttribute('aria-label', `Remove goal: ${tag.label}`); b.title = `Remove goal: ${tag.label}`;
        b.append(h('span', '', '×')); b.firstChild.setAttribute('aria-hidden', 'true');
        b.onclick = () => { st.ignore.push({ kind: 'goal', text: tag.key }); update(); st.input.focus(); };
        wrap.append(b);
      }
      st.chips.append(wrap);
    }
    // options
    const opts = [];
    if (trimmed) {
      const found = search((canAdd && p.title) || trimmed, searchContext(), 6);
      if (canAdd) opts.push({ type: 'add' });
      found.forEach(x => opts.push(x));
    }
    st.opts = opts;
    if (st.active > opts.length - 1) st.active = 0;
    st.list.replaceChildren();
    opts.forEach((o, i) => {
      const li = h('li', 'qk-opt qk-opt-' + o.type); li.id = 'qk-opt-' + i; li.dataset.index = i; li.setAttribute('role', 'option');
      const main = h('span', 'qk-opt-main'), meta = h('span', 'qk-opt-meta');
      if (o.type === 'add') {
        main.append(h('span', 'qk-opt-title', 'Add this task'));
        const bits = p.title ? [`“${p.title}”`, dayText(p.start_date, todayStr()), timeText(p.scheduled_time)] : ['Add a few words for the title'];
        const gl = goals.find(x => x.id === p.goal_id); if (gl && p.title) bits.push(gl.title);
        meta.textContent = p.dateError ? 'Correct the date to add this task' : bits.join(' · ');
        if (!p.title || p.dateError) li.setAttribute('aria-disabled', 'true');
      } else if (o.type === 'task') {
        main.append(h('span', 'qk-opt-title', o.title));
        meta.textContent = [o.goalTitle, o.date ? dayText(o.date, todayStr()) : 'No open days'].filter(Boolean).join(' · ');
      } else {
        main.append(h('span', 'qk-opt-title', o.title));
        meta.textContent = o.current ? 'Open this goal' : 'Goal that is not active';
      }
      main.append(meta);
      li.append(main);
      if (o.type !== 'add') li.append(h('span', 'qk-opt-kind', o.type === 'task' ? 'Task' : 'Goal'));
      st.list.append(li);
    });
    st.list.hidden = !opts.length;
    st.hint.hidden = Boolean(opts.length);
    if (!canAdd) st.hint.textContent = trimmed ? 'No matching tasks or goals.' : 'Search your tasks and goals, including completed ones.';
    st.input.setAttribute('aria-expanded', String(opts.length > 0));
    paintActive();
    st.add.disabled = !canAdd || !p.title || Boolean(p.dateError) || st.saving;
    // one polite announcement when the understanding changes
    const matches = opts.filter(o => o.type !== 'add').length;
    const count = matches || !canAdd ? `${matches} ${matches === 1 ? 'match' : 'matches'}` : '';
    const said = trimmed ? [canAdd && p.tokens.map(t => t.label).join(', '), count].filter(Boolean).join('. ') : '';
    if (said !== st.lastLive) { st.lastLive = said; st.live.textContent = said ? 'Understood: ' + said : ''; }
  }

  function activate(i) {
    const o = st.opts[i];
    if (!o || st.saving) return;
    if (o.type === 'add') save(); else openItem(o);
  }

  function setSaving(on) {
    st.saving = on;
    st.close.disabled = on;
    st.chips.inert = on;
    st.list.inert = on;
    st.input.readOnly = on; st.input.setAttribute('aria-busy', String(on));
    st.add.disabled = on || !st.p?.title || !!st.p.dateError; st.add.textContent = on ? 'Adding…' : 'Add Task'; st.more.disabled = on;
  }
  function fail(msg) { st.err.textContent = msg; st.input.focus(); }

  async function save() {
    if (st.saving) return;
    st.saving = true; // set before the first await: a second Enter does nothing
    try {
      const { db, ui, C } = app(), p = currentParse();
      st.err.textContent = '';
      if (p.dateError) { fail(p.dateError); return; }
      if (!p.title) { fail('Add a few words for the task title.'); return; }
      if (p.title.length > 300) { fail('Keep the title to 300 characters or fewer.'); return; }
      const goal = db.data.goals.find(x => x.id === p.goal_id);
      if (!goal || goal.status !== 'active') { fail('That goal is no longer active. Choose another goal.'); return; }
      const task = { title: p.title, description: null, milestone_id: null, goal_id: goal.id, recurrence_type: p.recurrence_type, start_date: p.start_date, end_date: null, scheduled_time: p.scheduled_time, interval_days: p.interval_days, days_of_week: p.days_of_week };
      let first;
      try { first = C.recurrence(task, C.addDays(p.start_date, 7))[0]; if (!first) throw new Error('That schedule has no days.'); } catch (e) { fail(e.message); return; }
      setSaving(true);
      const shown = p.title.length > 40 ? p.title.slice(0, 39) + '…' : p.title;
      const day = dayText(first.scheduled_date, todayStr()), when = /^(Today|Tomorrow)$/.test(day) ? `${PC().dateLabel(first.scheduled_date, { weekday: 'short' })} (${day.toLowerCase()})` : day;
      const msg = `Added “${shown}” to ${when}${p.scheduled_time ? ' at ' + timeText(p.scheduled_time) : ''}. ${repeatSentence(p)}`.trim();
      let created = null, err = null;
      const ok = await g('change')(async () => { try { created = await db.insert('tasks', task); } catch (e) { err = e; throw e; } },
        msg, () => { try { localStorage.setItem('gp-last-goal', goal.id); } catch { /* storage unavailable */ } ui.opened.add(goal.id + ':tasks'); }, { quiet: true });
      if (ok !== true && !created) {
        const gs = g('status'); if (err && typeof gs === 'function') gs('');
        setSaving(false); st.saving = false;
        fail(err ? err.message : 'Flowly is busy. Try again in a moment.');
        return;
      }
      // Saved. (If only the refresh afterwards failed, the app already told the person; the task exists.)
      setSaving(false); st.saving = false;
      st.ignore = []; st.override = null; st.input.value = '';
      st.swallowEnter = Date.now() + 600; // a quick second Enter must not land on the button that focus returns to
      st.dlg.close();
      if (ok === true) announceAdded(msg, created);
    } finally { st.saving = false; if (st.dlg && st.dlg.open) setSaving(false); }
  }

  // Removing a task cascades to all days. The client cannot atomically verify
  // those days before deletion, so offer a shortcut to the saved task instead.
  function announceAdded(msg, created) {
    const gs = g('status');
    if (typeof gs !== 'function') return;
    if (!created?.id) { gs(msg); return; }
    gs(msg, false, { label: 'View task', run: () => openItem(created) });
  }

  function moreOptions() {
    const p = st.p || currentParse(), raw = st.input.value.trim(), q = g('quickTask');
    if (typeof q !== 'function') return;
    st.skipFocus = true; st.ignore = []; st.override = null; st.input.value = '';
    st.dlg.close();
    q();
    const f = n => document.getElementById('field-' + n);
    const set = (n, v) => { const x = f(n); if (x && v != null && v !== '') { x.value = v; x.dispatchEvent(new Event('change', { bubbles: true })); } };
    if (!raw) return;
    set('title', p.title || raw);
    if (f('goal_id') && p.goal_id) set('goal_id', p.goal_id);
    if (p.dateError) { const date = f('start_date'); if (date) { date.value = ''; date.focus(); } }
    else set('start_date', p.start_date);
    set('scheduled_time', p.scheduled_time);
    if (p.recurrence_type !== 'once') {
      set('recurrence_type', p.recurrence_type); set('interval_days', p.interval_days);
      const box = document.querySelectorAll('#editor-fields input[name="weekday"]');
      box.forEach(c => { c.checked = (p.days_of_week || []).includes(Number(c.value)); });
      const more = document.querySelector('#editor-fields details.more-options'); if (more) more.open = true;
    }
  }

  async function openItem(o) {
    const { db, ui } = app(), gs = g('status');
    if (ui.busy) return;
    if (st.dlg.open) {
      st.skipFocus = true; st.ignore = []; st.override = null; st.input.value = '';
      st.dlg.close();
    }
    if (o.type === 'goal') { const goal = db.data.goals.find(x => x.id === o.id); if (goal && typeof g('openGoal') === 'function') g('openGoal')(goal); return; }
    const task = db.data.tasks.find(x => x.id === o.id);
    const match = task && taskResult(task, searchContext());
    if (!match?.current) {
      const goal = db.data.goals.find(x => x.id === o.goal_id);
      if (goal && typeof g('openGoal') === 'function') {
        ui.opened.add(goal.id + ':tasks');
        g('openGoal')(goal);
      } else gs('This task is no longer available.', true);
      return;
    }
    const date = match.date, onToday = date === todayStr() && ui.page !== 'calendar';
    if (onToday) ui.calmOpen = true;
    if (onToday && match.occurrence) g('setPage')('today');
    else {
      // Navigating loads the selected month through the normal planner path.
      const shown = await g('navigate')(() => {
        ui.view = onToday ? 'today' : ui.page === 'calendar' && ui.view !== 'today' ? ui.view : 'week';
        ui.page = onToday ? 'today' : 'calendar';
        ui.date = date; ui.selected = date;
      });
      if (shown === false) return;
    }
    const occ = db.data.task_occurrences.find(x => x.task_id === o.id && x.scheduled_date === date && x.status === 'pending'
      && (!match.occurrence || x.id === match.occurrence.id));
    if (!occ || !flash(occ.id)) { gs('This task is no longer open on that day. Try searching again.', true); return; }
    const day = dayText(date, todayStr());
    gs(`Showing “${task.title}” ${/^(Today|Tomorrow)$/.test(day) ? day.toLowerCase() : 'on ' + day}.`);
  }
  function flash(occId) {
    const row = Array.from(document.querySelectorAll('#day-agenda [data-occurrence]')).find(r => r.dataset.occurrence === occId && r.getClientRects().length);
    if (!row) return false;
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    if (row.scrollIntoView) row.scrollIntoView({ block: 'center' });
    row.classList.add('qk-flash');
    setTimeout(() => row.classList.remove('qk-flash'), 1600);
    return true;
  }

  function fit() {
    const v = root.visualViewport; if (!v || !st.dlg) return;
    st.dlg.style.top = Math.max(0, v.offsetTop) + 'px';
    st.dlg.style.setProperty('--qk-height', v.height + 'px');
  }
  function onClose() {
    if (st.vv) { st.vv.removeEventListener('resize', fit); st.vv.removeEventListener('scroll', fit); st.vv = null; }
    st.dlg.style.top = ''; st.dlg.style.removeProperty('--qk-height');
    const back = st.opener; st.opener = null;
    if (!st.skipFocus) { const t = back && back.isConnected ? back : document.getElementById('quick-task'); if (t && t.focus) t.focus(); }
    st.skipFocus = false;
  }

  function open(find = false) {
    if (!hasDoc) return;
    const { ui } = app(), init = g('initialized');
    if (!ui || ui.busy || init !== true) return;
    if (st.dlg && st.dlg.open) { st.input.focus(); return; }
    if (document.querySelector('dialog[open]')) return;
    const canAdd = activeGoals().length > 0;
    if (!canAdd && !find) { if (typeof g('goalDialog') === 'function') g('goalDialog')(); return; }
    if (!st.dlg) build();
    st.title.textContent = canAdd ? 'Add or Find' : 'Find';
    st.label.textContent = canAdd ? 'Task to add, or words to search for' : 'Find a task or goal';
    st.input.placeholder = canAdd ? 'Read ch 4 every Tue 7pm' : 'Search tasks and goals';
    st.foot.hidden = !canAdd;
    if (canAdd) st.hint.textContent = st.helpText;
    st.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    st.ignore = []; st.override = null; st.input.value = ''; st.err.textContent = ''; st.active = 0; st.lastLive = ''; st.skipFocus = false;
    update();
    st.dlg.showModal();
    const v = root.visualViewport; if (v) { st.vv = v; v.addEventListener('resize', fit); v.addEventListener('scroll', fit); fit(); }
    const m = g('PlannerMotion'); if (m && m.spring) { try { m.spring(st.dlg, { y: -12, scale: .99 }, 300); } catch { /* motion is optional */ } }
    st.input.focus();
  }

  // ---------- shortcuts ----------
  function usable(b) { return Boolean(b) && !b.disabled && (typeof b.getClientRects !== 'function' || b.getClientRects().length > 0); }
  function showHelp() {
    if (!st.help) {
      const d = h('dialog', 'quick-help'); d.id = 'quick-help'; d.setAttribute('aria-labelledby', 'qk-help-title');
      const head = h('header', 'qk-head'), t = h('h2', '', 'Keyboard Shortcuts'); t.id = 'qk-help-title';
      const x = h('button', 'icon-button'); x.type = 'button'; x.setAttribute('aria-label', 'Close');
      const ic = g('icon'); if (typeof ic === 'function') x.append(ic('x')); else x.textContent = '×';
      x.onclick = () => d.close(); head.append(t, x);
      const dl = h('dl', 'qk-keys');
      const rows = [['N or /', 'Add a task or search'], ['T', 'Go to today'], ['← →', 'Previous or next period'], ['1 2 3', 'Day, Week or Month'], ['?', 'Show this list']];
      if (root.AiAssistant && root.AiAssistant.open) rows.push(['Ctrl or ⌘ K', 'Ask Orion']);
      rows.forEach(([k, v]) => { dl.append(h('dt', '', k), h('dd', '', v)); });
      d.append(head, dl, h('p', 'qk-hint', 'Shortcuts pause while you type, when a dialog is open and during a live voice call.'));
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      document.body.append(d); st.help = d;
    }
    st.help.showModal();
  }
  function env() {
    const { ui } = app(), pl = document.getElementById('planner');
    return { ready: g('initialized') === true && Boolean(ui) && Boolean(pl) && !pl.hidden, busy: Boolean(ui && ui.busy), dialogOpen: Boolean(document.querySelector('dialog[open]')), live: Boolean(document.querySelector('#orion.is-live')), page: ui ? ui.page : '', els: [document.activeElement] };
  }
  function onKey(e) {
    let en; try { en = env(); } catch { return; }
    en.els.push(e.target);
    if (!shouldHandle(e, en)) return;
    const key = e.key.toLowerCase(), click = id => { const b = document.getElementById(id); if (usable(b)) b.click(); };
    if (key === 'n' || key === '/') { e.preventDefault(); open(key === '/'); }
    else if (key === '?') { e.preventDefault(); showHelp(); }
    else if (key === 't') {
      e.preventDefault();
      const b = document.getElementById('jump-today');
      if (en.page === 'calendar' && usable(b)) b.click(); else if (typeof g('setPage') === 'function') g('setPage')('today');
    }
    else if (key === 'arrowleft') { e.preventDefault(); click('previous-date'); }
    else if (key === 'arrowright') { e.preventDefault(); click('next-date'); }
    else { e.preventDefault(); const b = document.querySelector('#view-tabs [data-view="' + ({ 1: 'today', 2: 'week', 3: 'month' })[key] + '"]'); if (usable(b)) b.click(); }
  }
  if (hasDoc && typeof document.addEventListener === 'function' && !root.__plannerQuickKeys) {
    root.__plannerQuickKeys = true;
    document.addEventListener('keydown', onKey);
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && st.swallowEnter && Date.now() < st.swallowEnter) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  root.PlannerQuick = { open, parse, search, shouldHandle, repeatSentence, timeText, dayText };
})(typeof window !== 'undefined' ? window : globalThis);
