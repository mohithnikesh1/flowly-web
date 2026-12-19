// The introduction and the account form share index.html, including on GitHub Pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = name => readFileSync(path.join(root, name), 'utf8');
const html = read('index.html');

function entry(search = '', { tauri, standalone, ios, theme } = {}) {
  const document = { documentElement: { dataset: {} } };
  const window = tauri ? { [tauri]: {} } : {};
  if (theme) window.PlannerTheme = { resolved: () => theme };
  vm.runInNewContext(read('landing/entry.js'), {
    document, window, location: { search }, navigator: { standalone: ios },
    matchMedia: query => ({ matches: standalone && query === '(display-mode: standalone)' }),
    URLSearchParams
  });
  return document.documentElement.dataset;
}

test('web visitors land on the introduction even with unrecognized query parameters', () => {
  for (const query of ['', '?auth=unknown', '?campaign=flyer']) {
    assert.equal(entry(query).account, undefined, query);
  }
});

test('each account link uses a mode the entry script understands', () => {
  for (const mode of ['login', 'signup']) {
    assert.equal(entry('?from=home&auth=' + mode).account, mode);
    assert.ok(html.includes('href="?auth=' + mode + '"'));
  }
});

test('desktop always starts at the account screen, including legacy Home links', () => {
  for (const tauri of ['__TAURI_INTERNALS__','__TAURI__']) {
    for (const query of ['', '?home=1', '?auth=login', '?home=1&auth=unknown', '?home=1&auth=signup']) {
      const dataset = entry(query, {tauri});
      assert.equal(dataset.account,query.includes('auth=signup')?'signup':'login');
      assert.equal(dataset.desktop,'');
      assert.equal(dataset.installed,'');
      assert.equal(dataset.home,undefined);
    }
  }
  assert.equal(entry('?home=1').home,'');
});

test('standalone web apps retain explicit homepage navigation', () => {
  for (const setup of [{standalone:true}, {ios:true}]) {
    const dataset = entry('', setup);
    assert.equal(dataset.account, 'login');
    assert.ok('installed' in dataset);
    assert.equal(entry('?auth=signup', setup).account, 'signup');
    assert.equal(entry('?home=1', setup).account, undefined);
    assert.equal(entry('?home=1', setup).home, '');
    assert.equal(entry('?home=1&auth=login', setup).account, 'login');
    assert.equal(entry('?home=0', setup).account, 'login');
  }
});

test('navigation, controls and labels resolve to unique targets on the combined page', () => {
  const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), m => m[1]);
  const unique = new Set(ids);
  assert.equal(unique.size, ids.length, 'duplicate id');
  for (const [,id] of html.matchAll(/(?:href="#|aria-controls="|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(unique.has(id), 'missing target ' + id);
  }
});

test('the new assets ship with the web page and stay separate from the planner', () => {
  for (const [,name] of html.matchAll(/(?:src|srcset|href)="(landing\/[^"]+)"/g)) {
    assert.ok(existsSync(path.join(root, name)), name);
  }
  for (const [,file] of read('landing/landing.css').matchAll(/url\("([^"]+)"\)/g)) {
    assert.ok(existsSync(path.join(root, 'landing', file)), file);
  }
  assert.doesNotMatch(read('app.html'), /landing\//);
});

test('the account download notes match the linked desktop release', () => {
  const version = JSON.parse(read('desktop/src-tauri/tauri.conf.json')).version;
  for (const source of [html, read('auth.js')]) {
    const note = source.split('\n').find(line => line.includes('desktop-download-note'));
    assert.ok(note.includes('v' + version), 'stale release note ' + note);
  }
});

test('the landing page animates a calendar and links to the actual account flow', () => {
  const cover = html.slice(html.indexOf('<section class="week-hero"'),html.indexOf('<section class="highlights"'));
  assert.match(cover, /<button [^>]*id="hero-guest"><span>Continue as Guest/);
  assert.doesNotMatch(cover, /Make a Free Account|Try as Guest/);
  assert.match(cover, /id="guest-message" role="status"/);
  assert.match(html, /href="#tour">Orion/);
  assert.doesNotMatch(cover, /<picture|landing\/screens/);
  assert.match(cover, /<h1>Plans change\.<br>Just say so\.<\/h1>/);
  assert.match(cover, /id="hero-download" href="https:\/\/github\.com\/mohithnikesh1\/flowly-web\/releases\/latest"/);
  assert.match(cover, /class="mini-list"/);
  assert.match(cover, /class="agenda-grid"/);
  assert.match(cover, /aria-label="Pause animation"/);
  const project = 'https://github.com/mohithnikesh1/flowly-web';
  assert.ok(html.includes('href="' + project + '/releases/latest"'));
  assert.ok(html.includes('href="' + project + '"'));
  assert.ok(html.includes('Star Flowly on GitHub'));
  assert.doesNotMatch(html, /<iframe|try-sample|Apply Change|demo-create|scene-toggle/);
  assert.doesNotMatch(read('landing/landing.js'), /connectSample|examples\.js/);
  assert.match(html, /href="index\.html\?home=1" aria-label="Flowly home"/);
  assert.match(read('app.html'), /href="index\.html\?home=1">Flowly home/);
  assert.match(cover, /class="solid resume-link" href="app\.html"/);
});

test('each Orion stop updates the correct day without duplicating or losing tasks', async () => {
  const {weekAt, scenes} = await import('../landing/tour.js');
  const pianoDay = step => weekAt(step).filter(t => t.title === 'Piano practice').map(t=>t.day);
  assert.deepEqual(pianoDay(0), [1]);
  assert.deepEqual(pianoDay(1), [3]);
  assert.equal(weekAt(1).length,weekAt(0).length);
  assert.deepEqual(weekAt(2).filter(t=>t.day===2).map(t=>t.title),['Coffee with Jo','Lunch']);
  assert.deepEqual(weekAt(5).filter(t=>t.day===3).map(t=>t.title),['Yoga','Rehearse','Piano practice']);
  for (const scene of scenes) {
    for (const [index,stop] of scene.stops.entries()) {
      const step=scene.start+index;
      assert.ok(stop.at < scene.duration);
      assert.ok(!weekAt(step).some(t=>t.day===stop.day && t.title===stop.task.title));
      assert.ok(weekAt(step+1).some(t=>t.day===stop.day && t.title===stop.task.title));
    }
  }
  assert.deepEqual(pianoDay(0), [1]);
});

test('homepage guest entry waits for a click, guards duplicate requests and allows retry', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: id === 'caption' ? 'Continue as Guest' : '',
      classList: {toggle() {}},
      addEventListener(name, handler) { this[name] = handler; },
      querySelector() { return id === 'hero-guest' ? element('caption') : null; }
    });
    return elements.get(id);
  }
  let calls = 0, session = null;
  const auth = {
    getSession: async () => ({data:{session}}),
    async signInAnonymously() {
      calls++;
      return {error: calls === 1 ? new Error('Too many attempts') : null};
    }
  };
  const redirects = [];
  const location = {href:'https://example.org/flowly/',replace: target => redirects.push(target)};
  const document = {documentElement:{dataset:{}},getElementById:element,querySelector:element};
  const window = {location,supabase:{createClient:()=>({auth})}};
  vm.runInNewContext(read('auth.js'), {document,window,location,URL,navigator:{userAgent:''},
    SUPABASE_URL:'https://example.org',SUPABASE_PUBLISHABLE_KEY:'test'});
  const settle = () => new Promise(resolve=>setImmediate(resolve));
  await settle();
  assert.equal(calls,0);
  const button = element('hero-guest');
  button.click();
  button.click();
  assert.equal(button.disabled,true);
  assert.equal(element('tab-signup').disabled,true);
  assert.equal(element('tab-login').disabled,true);
  await settle();
  assert.equal(calls,1);
  assert.equal(redirects.length,0);
  assert.match(element('guest-message').textContent,/Too many attempts/);
  assert.equal(element('caption').textContent,'Continue as Guest');
  assert.equal(button.disabled,false);
  assert.equal(element('tab-signup').disabled,false);
  button.click();
  await settle();
  assert.equal(calls,2);
  assert.deepEqual(redirects,['https://example.org/flowly/app.html']);
  session = {user:{id:'existing'}};
  button.click();
  await settle();
  assert.equal(calls,2);
  assert.equal(redirects.length,2);
});

test('Home keeps a returning planner available, even when restored from browser history', async () => {
  const dataset = {installed:'',home:''};
  const stub = {addEventListener(){}, classList:{toggle(){}}};
  const document = {documentElement:{dataset}, getElementById:()=>stub, querySelector:()=>stub};
  const location = {href:'https://example.org/flowly/index.html?home=1',replace:()=>assert.fail('left home')};
  const events = {};
  let session = {user:{id:'existing',is_anonymous:true}};
  const auth = {getSession:async()=>({data:{session}})};
  const window = {location,supabase:{createClient:()=>({auth})},addEventListener:(name,fn)=>{events[name]=fn}};
  vm.runInNewContext(read('auth.js'), {document,window,location,URL,navigator:{userAgent:''},
    SUPABASE_URL:'https://example.org',SUPABASE_PUBLISHABLE_KEY:'test'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(dataset.returning,'');
  session = null;
  events.pageshow({persisted:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(dataset.returning,undefined);
});

test('web and installed planners default to light and honor explicit choices on reload', () => {
  let saved;
  const localStorage={getItem:()=>saved,setItem:(_,v)=>{saved=v}};
  function load(installed=false) {
    const window={matchMedia:q=>({matches:q.includes('dark') || installed,addEventListener(){}})};
    const document={documentElement:{setAttribute(){},removeAttribute(){}},querySelectorAll:()=>[]};
    vm.runInNewContext(read('theme.js'),{window,document,localStorage,navigator:{}});
    return window.PlannerTheme;
  }
  assert.equal(load().resolved(),'light');
  assert.equal(load(true).resolved(),'light');
  load().set('system');
  assert.equal(load().get(),'system');
  assert.equal(load().resolved(),'dark');
  load().set('light');
  assert.equal(load().resolved(),'light');
  load().set('dark');
  assert.equal(load().resolved(),'dark');
});

test('all entry screens use light without changing saved planner settings', () => {
  for (const query of ['', '?auth=signup', '?auth=login']) {
    assert.equal(entry(query, {theme:'dark'}).theme, 'light');
    assert.equal(entry(query, {theme:'light'}).theme, 'light');
    assert.equal(entry(query, {theme:'dark',standalone:true}).theme, 'light');
    assert.equal(entry(query, {theme:'dark',tauri:'__TAURI_INTERNALS__'}).theme, 'light');
  }
});

test('Orion previews the actual task, calendar offsets, and remaining check-ins', async () => {
  const { conversation } = await import('../landing/examples.js');
  const move = conversation('move', {title:'Call home'});
  assert.match(move.prompt, /Call home/);
  assert.equal(move.button, 'Apply Change');
  assert.equal(conversation('move', null).button, undefined);
  const study = conversation('plan', {title:'Biology'});
  assert.equal(study.heading, 'Adding to Biology');
  assert.equal(study.button, 'Create Selected');
  assert.deepEqual(study.items.map(item => item.offset), [0, 1, 2]);
  assert.deepEqual(conversation('voice', {title:'Books'}).items, [{title:'Library visit',offset:1}]);
  assert.equal(conversation('plan', null).button, undefined);
  assert.equal(conversation('today', null, {pending:['Proofread'],due:1}).answer, '• Proofread\n• 1 check-in');
  assert.match(conversation('today', null, {pending:[],due:0}).answer, /caught up/);
});

test('the sample uses actual Flowly rank totals and a fresh dataset on reset', async () => {
  const rank = require('../planner-rank.js');
  const core = require('../planner-core.js');
  const context = {PlannerCore:core};
  vm.runInNewContext(read('preview-data.js'), context);
  const sample = new context.PlannerData();
  const day = core.today(sample.timezone);
  const horizon = core.addDays(day, 3);
  await sample.refresh(horizon);
  const score = () => rank.total(sample.data).points;
  assert.equal(score(), 296);
  assert.equal(rank.rank(score()).name, 'Mover');
  const row = sample.data.task_occurrences.find(o => o.task_id === 't1');
  const original = {...row};
  await sample.update('task_occurrences', row.id, {status:'completed'}, original);
  await sample.refresh(horizon);
  assert.equal(score(), 306);
  assert.equal(rank.rank(score()).name, 'Builder');
  const fresh = new context.PlannerData();
  await fresh.refresh(horizon);
  assert.equal(rank.total(fresh.data).points, 296);
  await sample.update('task_occurrences', row.id, original, {...row});
  assert.equal(score(), 296);
  await sample.update('task_occurrences', row.id, {scheduled_date:core.addDays(day, 1)}, original);
  await sample.refresh(horizon);
  assert.equal(sample.data.task_occurrences.filter(o => o.task_id === 't1').length, 1);
  assert.equal(row.scheduled_date, core.addDays(day, 1));
});

test('the embedded planner runs offline and is separate from the real app', () => {
  const preview = read('preview.html');
  assert.match(preview, /connect-src 'none'/);
  assert.ok(preview.indexOf('sample-settings.js') < preview.indexOf('app.js'));
  assert.match(preview, /preview-data\.js/);
  assert.doesNotMatch(preview, /src="(?:https?:|supabase|planner-data)/);
  assert.doesNotMatch(read('app.html'), /sample-settings|workspace\.js|preview-data/);
  assert.doesNotMatch(html, /preview\.html/);
  assert.doesNotMatch(html, /what matters/i);
});
