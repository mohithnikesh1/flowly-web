// Markup contract: the ids, element types and structures the JavaScript depends on. A redesign may restyle anything,
// but these must stay, each exactly once, in the right kind of element. (Runtime-only parts are checked in their own files.)
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function tagOf(html, id) {
  const matches = [...html.matchAll(new RegExp(`<([a-z0-9]+)\\b[^>]*\\bid="${id}"[^>]*>`, 'g'))];
  return { count: matches.length, tag: matches[0]?.[1], open: matches[0]?.[0] || '' };
}

const APP_IDS = {
  planner: 'div', 'planning-view': 'div', 'goals-view': 'section', 'progress-view': 'section', 'settings-view': 'section',
  'page-name': null, 'quick-task': 'button', 'refresh-button': 'button', 'view-all-goals': 'button', 'previous-date': 'button',
  'next-date': 'button', 'jump-today': 'button', 'calendar-grid': 'div', 'schedule-heading': 'h1', 'schedule-subtitle': 'p',
  'day-agenda': 'div', 'day-summary': null, 'today-count': null, 'goals-list': 'div', 'goal-count': null, 'goal-filter': 'select',
  'new-goal': 'button', 'focus-goals': 'div', 'focus-checkins': 'div', 'progress-list': 'div', 'overdue-panel': 'section',
  'overdue-list': 'div', 'more-overdue': 'button', 'editor-dialog': 'dialog', 'editor-form': 'form', 'editor-fields': 'div',
  'editor-title': null, 'editor-error': null, 'save-editor': 'button', 'close-editor': 'button', 'cancel-editor': 'button',
  'detail-dialog': 'dialog', 'detail-title': null, 'detail-content': 'div', 'close-detail': 'button', 'confirm-dialog': 'dialog',
  'confirm-title': null, 'confirm-copy': null, 'accept-confirm': 'button', 'cancel-confirm': 'button', 'logout-button': 'button',
  'welcome-message': null, 'settings-email': null, 'settings-timezone': null, 'timezone-label': null, 'account-name': null,
  'user-initial': null, 'startup-error': 'div', 'startup-message': 'p', 'retry-button': 'button', 'page-status': 'p',
  'saving-indicator': null, celebration: 'div', 'reduce-motion': 'input', 'view-tabs': 'div',
  'history-view': 'section', 'overdue-view': 'section', 'overdue-heading': 'h2', 'overdue-review': 'button', 'overdue-skip-all': 'button', 'history-full': 'div', 'history-back': 'button',
};

for (const file of ['app.html', 'preview.html']) {
  test(`${file}: every id the planner code uses exists once, in the right element`, () => {
    const html = read(file);
    for (const [id, tag] of Object.entries(APP_IDS)) {
      const found = tagOf(html, id);
      assert.equal(found.count, 1, `${file}: #${id} should appear exactly once (found ${found.count})`);
      if (tag) assert.equal(found.tag, tag, `${file}: #${id} should be a <${tag}>`);
    }
    // No id may be duplicated anywhere on the page.
    const all = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(all.filter((id, i) => all.indexOf(id) !== i), [], `${file}: duplicate ids`);
  });
  test(`${file}: structures the scripts mount into are intact`, () => {
    const html = read(file);
    // Orion (voice.js) and the guest banner (guest.js) mount next to .topbar; .actions must be a direct child of it.
    assert.match(html, /<header class="topbar"><p class="toolbar-title">.*?<\/p><div class="actions">/, `${file}: .topbar > .actions`);
    assert.match(html, /<nav class="main-nav">/, `${file}: .main-nav (the phone Settings tab is appended here)`);
    assert.match(html, /<section id="settings-view"[\s\S]*?<div class="settings-card">/, `${file}: #settings-view .settings-card (voice settings mount here)`);
    // Day/Week/Month buttons are inside #view-tabs (the AI review has its own [data-view] buttons).
    const tabs = html.match(/<div class="view-tabs[^"]*" id="view-tabs"[^>]*>(.*?)<\/div>/);
    assert.ok(tabs, `${file}: #view-tabs`);
    assert.deepEqual([...tabs[1].matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]), ['today', 'week', 'month']);
    // The goal filter keeps exactly its four options; the segmented control drives it.
    const select = html.match(/<select id="goal-filter"[^>]*>(.*?)<\/select>/);
    assert.deepEqual([...select[1].matchAll(/value="([a-z]+)"/g)].map((m) => m[1]).sort(), ['active', 'all', 'completed', 'paused']);
    assert.match(select[0], /<select id="goal-filter" hidden>/, `${file}: the bridged select is hidden (not focusable, not announced twice)`);
    const filters = html.match(/id="goal-filter-tabs"[^>]*>(.*?)<\/div>/);
    assert.deepEqual([...filters[1].matchAll(/data-filter="([a-z]+)"/g)].map((m) => m[1]).sort(), ['active', 'all', 'completed', 'paused']);
    // Settings is a list of sections; each section's pane is marked, and voice/history mount inside the detail column.
    assert.deepEqual([...html.matchAll(/data-settings="([a-z]+)"/g)].map((m) => m[1]), ['account', 'appearance', 'calendar', 'voice', 'history']);
    assert.deepEqual([...html.matchAll(/data-pane="([a-z]+)"/g)].map((m) => m[1]), ['account', 'appearance', 'calendar']);
    assert.match(html, /<div class="settings-detail">[\s\S]*?<div class="settings-card">/, file + ': .settings-card sits inside .settings-detail');
    // Editor fields stay inside the form (FormData reads them there).
    assert.match(html, /<form id="editor-form">[\s\S]*?<div id="editor-fields"><\/div>[\s\S]*?<\/form>/);
    // The status line is a live region.
    assert.match(tagOf(html, 'page-status').open, /role="status"/);
    assert.match(tagOf(html, 'page-status').open, /aria-live="polite"/);
    // Theme is applied before the stylesheet paints.
    assert.ok(html.indexOf('<script src="theme.js"></script>') < html.indexOf('style.css'), `${file}: theme.js loads before style.css`);
  });
}

test('login page keeps the ids auth.js uses', () => {
  const html = read('index.html');
  for (const id of ['login-form', 'auth-message', 'auth-submit', 'try-guest', 'email', 'password', 'tab-login', 'tab-signup', 'auth-title', 'auth-subtitle', 'captcha']) {
    assert.equal(tagOf(html, id).count, 1, `index.html: #${id}`);
  }
  assert.equal(tagOf(html, 'login-form').tag, 'form');
  assert.match(html, /role="tablist"/);
});

test('login page offers the Windows and Mac desktop apps, hidden until auth.js shows one', () => {
  const html = read('index.html'), auth = read('auth.js');
  assert.match(tagOf(html, 'desktop-download').open, /\shidden(\s|>)/, 'hidden by default (mobile, Mac, inside the app)');
  // The installers live on this repository's GitHub Releases page, not in the site (Pages can't serve big LFS files).
  const release = 'https://github.com/mohithnikesh1/flowly-web/releases/download/v';
  const win = tagOf(html, 'desktop-download-link').open.match(/href="([^"]+)"/)[1];
  const mac = auth.match(/link\.href = '([^']+)'/)[1];
  assert.ok(win.startsWith(release) && /_x64-setup\.exe$/.test(win), 'Windows link: ' + win);
  assert.ok(mac.startsWith(release) && /_universal\.dmg$/.test(mac), 'Mac link: ' + mac);
  const version = JSON.parse(read('desktop/src-tauri/tauri.conf.json')).version;
  for (const url of [win, mac]) assert.ok(url.includes(`/v${version}/Flowly_${version}_`), `link matches app version ${version}: ${url}`);
  assert.match(auth, /__TAURI_INTERNALS__/, 'never offered inside the desktop app');
  assert.match(auth, /Windows NT/);
});

test('assistant, voice and guest scripts keep their mount points and ids', () => {
  const ai = read('ai-assistant.js'), voice = read('voice.js'), guest = read('guest.js');
  for (const id of ['ai-panel', 'ai-close-button', 'ai-messages', 'ai-form', 'ai-input', 'ai-send-button', 'ai-status']) {
    const count = (ai.match(new RegExp(`id="${id}"`, 'g')) || []).length + (ai.match(new RegExp(`\\.id = '${id}'`, 'g')) || []).length;
    assert.equal(count, 1, `ai-assistant.js creates #${id} once`);
  }
  assert.match(ai, /button\.id = 'ai-toggle-button'/);
  assert.match(ai, /aria-label="Message Orion"/, 'the chat input has a label');
  assert.match(ai, /event\.key === 'Escape'/, 'Escape closes the chat panel');
  for (const id of ['ai-review-dialog', 'ai-review-title', 'ai-review-cancel', 'ai-review-archive', 'ai-review-apply', 'ai-review-calendar', 'ai-legend']) {
    assert.ok(ai.includes(`id="${id}"`) || ai.includes(`id = '${id}'`), `ai-assistant.js review #${id}`);
  }
  assert.match(ai, /dialog\.close\('apply'\)/); assert.match(ai, /dialog\.close\('cancel'\)/); assert.match(ai, /dialog\.close\('archive'\)/);
  assert.match(voice, /topbar\.insertBefore\(root, topbar\.querySelector\('\.actions'\)\)/, 'Orion mounts before .topbar .actions');
  assert.match(voice, /voiceSelect\.id = 'orion-voice'/);
  assert.match(guest, /extra\.id = 'account-extra'/);
  assert.match(guest, /logout\.onclick = async/, 'the guest logout warning wraps the logout button');
  assert.match(guest, /setAttribute\('aria-labelledby', heading\.id\)/, 'guest dialogs are named');
});
