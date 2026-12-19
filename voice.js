/* Orion voice mode (Phase 3). Hands-free conversation with the planner assistant, like a phone voice assistant:
   it listens, answers in a natural voice, and stops talking as soon as you start.
   Starts from a button in the top bar; while on, a gold orb floats at the bottom of the page and swells with the voice. Only Orion's words are shown, as a caption above it.
   Off unless switched on for this device: open the app with ?voice=1 (remembered), or ?voice=0 to switch it off.
   Hearing: short clips go to the ai-transcribe Edge Function. Thinking: the existing assistant (ai-chat) in voice mode.
   Changes asked for by voice apply straight away, one per turn (with Undo, and "undo" by voice): moves, check-ins, new
   plans, additions and bulk changes. Deletions, and changes where the day had to be guessed, open the review popup. Speaking: the Kokoro voice model running in this browser (free); the browser's
   built-in voice is the backup. Nothing is recorded or stored. */
(function () {
  'use strict';
  const V = window.VoiceCore;
  const FLAG = 'gp-voice', VOICE_PREF = 'gp-orion-voice-name';
  // The natural voice is a one-time download (about 90-300 MB), so it is only fetched after the person asks for it.
  const NATURAL = 'gp-orion-natural', TIP_SHOWN = 'gp-orion-natural-tip';
  // Conversation mode: 'live' (OpenAI's realtime voice: most natural, interruptible) or 'classic' (transcribe, think, speak).
  const ENGINE = 'gp-orion-engine';
  const VOICES = [['bm_george', 'George (British)'], ['bm_fable', 'Fable (British)'], ['am_michael', 'Michael (American)'], ['am_fenrir', 'Fenrir (American)'], ['bf_emma', 'Emma (British)'], ['af_heart', 'Heart (American)']];

  // Orion is on for everyone unless turned off on this device (Settings, or ?voice=0). ?voice=1 turns it back on.
  function flagOn() {
    try {
      const p = new URLSearchParams(location.search).get('voice');
      if (p === '1') localStorage.removeItem(FLAG);
      if (p === '0') localStorage.setItem(FLAG, 'off');
      return localStorage.getItem(FLAG) !== 'off';
    } catch { return true; }
  }
  // When Orion is off, Settings still offers to turn it back on.
  function offerTurnOn() {
    const card = document.querySelector('#settings-view .settings-card');
    if (!card) return;
    const box = document.createElement('div'); box.className = 'orion-voice-settings';
    const h = document.createElement('h2'); h.textContent = 'Voice assistant';
    const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Orion, the voice assistant, is turned off on this device.';
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Turn on Orion';
    b.addEventListener('click', () => { try { localStorage.removeItem(FLAG); } catch { /* storage blocked */ } location.reload(); });
    const body = document.createElement('div'); body.className = 'group-body'; body.append(p, b);
    box.append(h, body);
    card.append(box);
  }
  const topbar = document.querySelector('.topbar');
  if (!V || !window.AiAssistant || !topbar || document.body.dataset.preview === 'true') return;
  if (!flagOn()) { offerTurnOn(); return; }
  const stored = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };

  const S = {
    active: false, state: 'off', muted: false, ctx: null, stream: null, source: null, node: null, sink: null, rate: 48000,
    vad: null, bargeVad: null, preroll: [], recording: null, micDb: -100, outDb: -100, pulse: 0,
    queue: [], speaking: false, replyDone: true, after: 'listen', sentences: null, spokeThisReply: 0, expecting: false,
    awaitingReview: false, textReply: '', textNoted: false, browserVoice: null, raf: 0, watchdog: 0, log: [], chunks: 0,
    playing: null, outAnalyser: null, outBuf: null, micAnalyser: null, freq: null, turn: null, timings: [], generation: 0, session: 0, request: 0,
    tts: { worker: null, state: 'off', device: null, next: 1, waiting: new Map(), voice: stored(VOICE_PREF, 'bm_george'), progress: {} },
    engine: 'classic', live: null, liveAudio: null, micBuf: null,
  };
  const liveWanted = () => stored(ENGINE, 'live') !== 'classic' && Boolean(window.OrionLive && window.RTCPeerConnection);
  const note = (text) => { S.log.push(`${(performance.now() / 1000).toFixed(1)}s ${text}`); if (S.log.length > 40) S.log.shift(); };
  const PREROLL_CHUNKS = 48; // about 1 s kept from before speech is detected, so the first words aren't cut off (even when cutting in)
  const LABELS = { off: 'Voice assistant', starting: 'Starting…', listening: 'Listening', hearing: 'Hearing you', thinking: 'Thinking', speaking: 'Speaking', muted: 'Mic off', review: 'Check the screen', error: 'Try again' };

  // ---------- interface: a voice strip in the top bar, between the page name and the buttons ----------
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const ICONS = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    micOff: '<path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
    end: '<path d="M2 13.2c.9-3.4 5-5.2 10-5.2s9.1 1.8 10 5.2a1.8 1.8 0 0 1-1.3 2.2l-3.3.8a1.7 1.7 0 0 1-2.1-1.4l-.3-2a12 12 0 0 0-6 0l-.3 2a1.7 1.7 0 0 1-2.1 1.4l-3.3-.8A1.8 1.8 0 0 1 2 13.2Z"/>',
    done: '<path d="m5 12 4.5 4.5L19 7"/>',
  };
  const iconButton = (icon, labelText) => {
    const b = el('button'); b.type = 'button'; b.title = labelText; b.setAttribute('aria-label', labelText);
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`; return b;
  };
  const root = el('section', 'orion'); root.id = 'orion'; root.setAttribute('aria-label', 'Orion voice assistant'); root.dataset.state = 'off';
  const strip = el('div', 'orion-strip');
  const core = el('span', 'orion-core'); core.setAttribute('aria-hidden', 'true');
  const name = el('span', 'orion-name', 'ORION');
  const canvas = el('canvas', 'orion-wave'); canvas.setAttribute('aria-hidden', 'true');
  const stateText = el('span', 'orion-state sr-only', LABELS.off); stateText.setAttribute('role', 'status');
  const startBtn = el('button', 'orion-start'); startBtn.type = 'button';
  // A gold badge with three voice bars (Flowly's rounded square), then the label. Fixed markup, no user content.
  startBtn.innerHTML = '<span class="orion-start-icon" aria-hidden="true"><i></i><i></i><i></i></span><span class="orion-start-label">Talk to Orion</span>';
  startBtn.title = 'Start Orion. It uses your microphone; audio is turned into text and never stored.';
  const controls = el('div', 'orion-controls');
  const doneBtn = iconButton('done', 'Done talking'), micBtn = iconButton('mic', 'Mute'), stopBtn = iconButton('stop', 'Stop reply'), endBtn = iconButton('end', 'End voice session');
  micBtn.setAttribute('aria-pressed', 'false');
  doneBtn.classList.add('orion-done');
  endBtn.classList.add('orion-end');
  controls.append(doneBtn, micBtn, stopBtn, endBtn); controls.hidden = true; stopBtn.hidden = true; doneBtn.hidden = true;
  const naturalBtn = el('button', 'orion-natural', 'Natural voice'); naturalBtn.type = 'button';
  naturalBtn.title = "Download Orion's natural voice for a much better experience (one time, about 90-300 MB; it then runs on this device).";
  strip.append(core, name, canvas, stateText, startBtn, naturalBtn, controls);
  // Only Orion's words are shown: the sentence it is saying right now.
  const caption = el('div', 'orion-caption'); const captionText = el('p'); caption.append(captionText);
  caption.setAttribute('aria-live', 'polite');
  caption.setAttribute('role', 'region');
  caption.setAttribute('aria-label', 'Orion caption');
  root.append(strip, caption);
  const goHome = () => {
    if (root.classList.contains('is-live')) { if (root.parentElement !== document.body) document.body.append(root); }
    else if (root.parentElement !== topbar) topbar.insertBefore(root, topbar.querySelector('.actions'));
  };
  goHome();
  // The live controls travel with the active surface. A wide chat panel also moves
  // the toolbar, without necessarily resizing its actions. Never float over it.
  // Open modals in the order they were opened (document order is not stacking order: Edit opens over Goal details).
  const modalStack = [];
  function dockTarget(dialog) {
    const header = dialog.querySelector(':scope > header, :scope > form > header');
    if (header) return header;
    // Headerless dialogs (confirmations) get a small dock row at the top.
    let slot = dialog.querySelector(':scope > .orion-dock');
    if (!slot) { slot = document.createElement('div'); slot.className = 'orion-dock'; dialog.prepend(slot); }
    return slot;
  }
  function dock() {
    const open = Array.from(document.querySelectorAll('dialog[open]'));
    for (let i = modalStack.length - 1; i >= 0; i--) if (!open.includes(modalStack[i])) modalStack.splice(i, 1);
    open.forEach((d) => { if (!modalStack.includes(d)) modalStack.push(d); });
    const top = modalStack[modalStack.length - 1];
    const panel = document.getElementById('ai-panel');
    // Where chat covers the toolbar, put the existing start button in chat
    // too. This preserves the same consent check, call and keyboard controls.
    const live = root.classList.contains('is-live');
    const inChat = panel && !panel.hidden && (live || panel.hasAttribute('aria-modal'));
    let target = null;
    if (live && top) target = dockTarget(top);
    else if (inChat) target = panel.querySelector('.ai-panel-header');
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    if (target) {
      if (root.parentElement !== target) {
        const close = target.querySelector(':scope > button.icon-button');
        if (close) target.insertBefore(root, close); else target.append(root);
      }
    } else goHome();
    root.classList.toggle('is-docked', live && Boolean(target));
    if (live && target) caption.tabIndex = 0;
    else caption.removeAttribute('tabindex');
    document.documentElement.classList.toggle('orion-floating', root.classList.contains('is-live') && !target);
    if (focused && document.activeElement !== focused) focused.focus();
  }
  let docking = true;
  const dockObserver = new MutationObserver(() => { if (docking) dock(); });
  dockObserver.observe(document.body, { attributes: true, attributeFilter: ['open', 'hidden', 'aria-modal'], subtree: true });
  // Turning voice off on this device stops the docking for good (Orion must not come back).
  const stopDocking = () => { docking = false; dockObserver.disconnect(); };

  function setState(state, text) {
    S.state = state;
    root.dataset.state = state;
    stateText.textContent = text || LABELS[state] || '';
    stopBtn.hidden = !(state === 'speaking' || state === 'thinking');
    doneBtn.hidden = state !== 'hearing';
    clearTimeout(S.longTurnTimer);
    // A long turn in a noisy place: point out that tapping Done sends it now.
    if (state === 'hearing') S.longTurnTimer = setTimeout(() => { if (S.state === 'hearing') showCaption('Still listening. Tap Done when you have finished.', 5000); }, 9000);
    if (state === 'review') showCaption('Have a look at the changes on screen, then approve or dismiss them.');
    if (reducedMotion()) draw(performance.now());
  }
  let captionTimer = 0, captionFrame = 0;
  function hideCaption() {
    // Keep a scrollable transcript on screen while someone reads it with the keyboard.
    if (document.activeElement === caption) {
      captionTimer = setTimeout(hideCaption, 1000);
      return;
    }
    caption.classList.remove('is-shown');
  }
  function showCaption(text, holdMs) {
    clearTimeout(captionTimer);
    if (!text) { caption.classList.remove('is-shown'); return; }
    captionText.textContent = text; caption.classList.add('is-shown');
    if (root.classList.contains('is-docked') && !captionFrame) {
      captionFrame = requestAnimationFrame(() => {
        captionFrame = 0;
        if (document.activeElement !== caption && !caption.matches(':hover')) caption.scrollTop = caption.scrollHeight;
      });
    }
    if (holdMs) captionTimer = setTimeout(hideCaption, holdMs);
  }
  const fadeCaption = (ms = 2600) => { clearTimeout(captionTimer); captionTimer = setTimeout(hideCaption, ms); };

  // ---------- natural voice: opt-in download ----------
  let naturalStatus = null, naturalSettingsBtn = null;
  const naturalWanted = () => stored(NATURAL, '') === 'on';
  // True if the model files are already in the browser cache (transformers.js keeps them in Cache Storage).
  async function modelCached() {
    try {
      if (!('caches' in window)) return false;
      const keys = await (await caches.open('transformers-cache')).keys();
      return keys.some((r) => /kokoro/i.test(r.url) && /\.onnx/i.test(r.url));
    } catch { return false; }
  }
  // Loads the natural voice only when the person asked for it and it won't start a surprise download.
  async function maybeLoadNatural() {
    if (S.tts.worker || !naturalWanted()) { refreshNatural(); return; }
    if (await modelCached()) loadVoiceModel(true); // cache only: never a surprise download
    else { S.tts.evicted = true; refreshNatural(); } // the browser cleared it: offer the download again
  }
  function enableNatural() {
    try { localStorage.setItem(NATURAL, 'on'); } catch { /* storage blocked */ }
    // After a failed attempt, start over with a fresh loader.
    if (S.tts.state === 'failed') { try { S.tts.worker && S.tts.worker.terminate(); } catch { /* already gone */ } S.tts.worker = null; S.tts.state = 'off'; }
    S.tts.evicted = false;
    loadVoiceModel();
    showCaption("Downloading Orion's natural voice. Until it's ready, Orion keeps using the basic voice.", 6000);
    refreshNatural();
  }
  function refreshNatural() {
    const st = S.tts.state;
    naturalBtn.hidden = st === 'loading' || st === 'ready';
    naturalBtn.textContent = S.tts.evicted ? 'Natural voice (download again)' : 'Natural voice';
    if (naturalStatus) {
      naturalStatus.textContent = st === 'ready' ? 'Natural voice: ready on this device.'
        : st === 'loading' ? 'Natural voice: downloading…'
        : st === 'failed' ? "Natural voice: couldn't load on this device. Orion uses the basic voice."
        : S.tts.evicted ? 'Natural voice: your browser cleared it to save space. Download it again to use it.'
        : 'Natural voice: not downloaded.';
      naturalSettingsBtn.hidden = st === 'loading' || st === 'ready';
      naturalSettingsBtn.textContent = st === 'failed' ? 'Try again' : S.tts.evicted ? 'Download again' : 'Download Natural Voice';
    }
  }
  naturalBtn.addEventListener('click', (e) => { e.stopPropagation(); enableNatural(); });

  // ---------- the Kokoro voice (runs in a background thread) ----------
  function loadVoiceModel(cacheOnly = false) {
    if (S.tts.worker || typeof Worker === 'undefined') return;
    try { S.tts.worker = new Worker('voice-tts-worker.js', { type: 'module' }); } catch (e) { S.tts.state = 'failed'; note(`voice model unavailable: ${e.message}`); refreshNatural(); return; }
    S.tts.state = 'loading';
    refreshNatural();
    S.tts.worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'progress') {
        S.tts.progress[m.file] = [m.loaded || 0, m.total || 0];
        const all = Object.values(S.tts.progress), loaded = all.reduce((n, [l]) => n + l, 0), total = all.reduce((n, [, t]) => n + t, 0);
        if (total && ['listening', 'muted', 'starting'].includes(S.state)) stateText.textContent = `Voice ${Math.floor(loaded / total * 100)}%`;
      } else if (m.type === 'not-cached') {
        // Something wasn't in the browser's cache any more: offer the download again rather than fetching it unasked.
        note('natural voice not fully cached: offering the download again');
        try { S.tts.worker.terminate(); } catch { /* already gone */ }
        S.tts.worker = null; S.tts.state = 'off'; S.tts.evicted = true; refreshNatural();
      } else if (m.type === 'ready') {
        S.tts.state = 'ready'; S.tts.device = m.device; note(`voice model ready on ${m.device} in ${m.ms} ms`); refreshNatural();
        if (S.state === 'listening' || S.state === 'muted') setState(S.state);
      } else if (m.type === 'audio' || m.type === 'error' || m.type === 'skipped') {
        const resolve = S.tts.waiting.get(m.id); S.tts.waiting.delete(m.id);
        if (m.type === 'error') { note(`voice error: ${m.message}`); if (m.id === undefined) { S.tts.state = 'failed'; refreshNatural(); } }
        if (resolve) resolve(m.type === 'audio' ? m : null);
      }
    };
    S.tts.worker.onerror = (e) => { S.tts.state = 'failed'; refreshNatural(); note(`voice model failed: ${e.message || 'worker error'}`); S.tts.waiting.forEach(r => r(null)); S.tts.waiting.clear(); };
    S.tts.worker.postMessage({ type: 'load', voice: S.tts.voice, cacheOnly });
  }
  function synthesize(text) {
    if (S.tts.state !== 'ready') return Promise.resolve(null);
    const id = S.tts.next++;
    return new Promise((resolve) => { S.tts.waiting.set(id, resolve); S.tts.worker.postMessage({ type: 'speak', id, text, voice: S.tts.voice, generation: S.generation }); });
  }

  // ---------- starting and stopping ----------
  async function init() {
    if (S.active || S.state === 'starting') return;
    // Voice mode needs a signed-up, confirmed account; otherwise explain instead of starting.
    if (window.AiAccess && !(await window.AiAccess.allow())) return;
    startBtn.disabled = true; setState('starting');
    if (liveWanted()) {
      const how = await initLive();
      if (how !== 'fallback') { startBtn.disabled = false; return; }
      note('live voice unavailable: using the classic voice');
      setState('starting');
    }
    maybeLoadNatural();
    try {
      S.ctx = new AudioContext();
      await S.ctx.resume();
      S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } });
      await S.ctx.audioWorklet.addModule('voice-worklet.js');
      S.source = S.ctx.createMediaStreamSource(S.stream);
      S.node = new AudioWorkletNode(S.ctx, 'orion-capture');
      S.sink = S.ctx.createGain(); S.sink.gain.value = 0; // keeps the capture running without playing the mic back
      S.source.connect(S.node); S.node.connect(S.sink); S.sink.connect(S.ctx.destination);
      S.node.port.onmessage = (e) => onSamples(e.data);
      S.outAnalyser = S.ctx.createAnalyser(); S.outAnalyser.fftSize = 1024; S.outAnalyser.smoothingTimeConstant = 0.6; S.outAnalyser.connect(S.ctx.destination);
      S.micAnalyser = S.ctx.createAnalyser(); S.micAnalyser.fftSize = 1024; S.micAnalyser.smoothingTimeConstant = 0.6; S.source.connect(S.micAnalyser);
      S.outBuf = new Float32Array(S.outAnalyser.fftSize);
      S.rate = S.ctx.sampleRate;
      S.vad = V.createVad();
      // Stricter detector used while Orion talks: needs a clear, sustained voice before it interrupts.
      S.bargeVad = V.createVad({ startMargin: 18, startFrames: 8, minLevel: -45, warmupMs: 0 });
    } catch (e) {
      startBtn.disabled = false;
      const msg = e && e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it from the address bar, then press Start again.' : `I couldn't start the microphone (${e && e.message ? e.message : 'unknown error'}).`;
      showCaption(msg, 8000); setState('error'); stopAudio(); return;
    }
    startBtn.disabled = false;
    S.active = true; S.session++; S.muted = false; setMicButton();
    root.classList.add('is-live'); startBtn.hidden = true; controls.hidden = false; dock();
    chooseBrowserVoice();
    // Greet with the natural voice if it's already cached; otherwise don't keep the user waiting.
    const t0 = performance.now();
    while (S.tts.state === 'loading' && performance.now() - t0 < 4000) await new Promise(r => setTimeout(r, 100));
    let tip = '';
    if (S.tts.state !== 'ready' && S.tts.state !== 'loading' && !stored(TIP_SHOWN, '')) {
      tip = ' Tip: for a much more natural voice, open your profile, then Voice Assistant, and download it. It is a one-time download.';
      try { localStorage.setItem(TIP_SHOWN, '1'); } catch { /* storage blocked */ }
    }
    if (S.active) say(V.greeting(greetingInfo()) + tip, 'listen');
  }

  function stopAudio() {
    try { S.stream && S.stream.getTracks().forEach(t => t.stop()); } catch { /* already stopped */ }
    try { S.ctx && S.ctx.close(); } catch { /* already closed */ }
    S.stream = S.ctx = S.source = S.node = S.sink = S.outAnalyser = S.micAnalyser = null; S.recording = null; S.preroll = []; S.playing = null;
  }

  function end() {
    if (S.engine === 'live') {
      const call = S.live; S.live = null; S.engine = 'classic'; S.playing = null;
      if (call) call.end();
      if (S.liveAudio) { S.liveAudio.srcObject = null; S.liveAudio = null; }
    }
    S.active = false; S.session++; S.request++; S.expecting = false; S.awaitingReview = false;
    // Stops a reply still on its way, and any small changes from it not yet applied (they open the review popup instead).
    try { AiAssistant.cancel(); } catch { /* nothing streaming */ }
    cancelSpeech();
    stopAudio();
    root.classList.remove('is-live'); startBtn.hidden = false; controls.hidden = true; dock();
    showCaption('');
    setState('off');
    const editor = document.querySelector('dialog[open] :is(.icon-button, button:not([disabled]))');
    const composer = document.querySelector('#ai-panel:not([hidden]) #ai-input');
    (editor || composer || startBtn).focus({ preventScroll: true });
  }


  // ---------- live voice (OpenAI Realtime, see voice-realtime.js) ----------
  async function liveRequest(action, body) {
    const { data: { session } } = await client.auth.getSession();
    if (!session) return { error: 'Please log in again.' };
    const res = await fetch(`${SUPABASE_URL}/functions/v1/realtime-voice`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
    });
    return res.json().catch(() => ({ error: "Orion's live voice isn't available right now.", fallback: true }));
  }

  // A change Orion asked for: checked by the server, then applied here like a spoken change (with Undo). The result is told
  // back to Orion in plain words, and it says what happened.
  async function liveTool(call, labels) {
    // call.current: the reply asking for this wasn't stopped since (checked again right before anything is saved).
    const guard = () => S.active && S.engine === 'live' && (typeof call.current !== 'function' || call.current());
    if (call.name === 'undo_last_change') {
      const r = await AiAssistant.undoLastVoiceChange(guard);
      if (r.ok) return `Undone: ${r.summary}.`;
      return r.reason === 'nothing' ? 'Not done: there is no change from this conversation to undo.' : `Not done: ${r.reason || 'it could not be undone'}.`;
    }
    // "Where is my ... task?": looked up and shown on this page (nothing is changed, so nothing goes to the server).
    if (call.name === 'find_task') {
      let query = '';
      try { query = String(JSON.parse(call.arguments || '{}').query || ''); } catch { query = ''; }
      if (!window.OrionPoint || !query.trim()) return 'Not found: I could not tell which task you mean.';
      try { return (await window.OrionPoint.find(query)).text; } catch { return 'Not found: the planner could not be searched just now.'; }
    }
    // "Open settings / show me the calendar / where do I change the theme": done on this page, nothing is changed.
    if (call.name === 'show_page') {
      let want = null;
      try { want = JSON.parse(call.arguments || '{}'); } catch { want = null; }
      if (!window.OrionPoint || !want) return 'Not shown: I could not tell which page you mean.';
      try { return (await window.OrionPoint.go({ page: want.page, view: want.view, date: want.date, section: want.settings_section, goal: want.goal, point: want.point_at })).text; } catch { return 'Not shown: the page could not be opened just now.'; }
    }
    // "Press New Task for me": pressed on this page, like a tap (never in Settings, never a confirmation).
    if (call.name === 'press_button') {
      let want = null;
      try { want = JSON.parse(call.arguments || '{}'); } catch { want = null; }
      if (!window.OrionPoint || !window.OrionPoint.press || !want) return 'Not pressed: I could not tell which button you mean.';
      if (!guard()) return 'Not done: the voice session ended.';
      try { return (await window.OrionPoint.press({ label: want.label, page: want.page, only_point: want.only_point === true })).text; } catch { return 'Not pressed: that could not be done just now.'; }
    }
    const r = await liveRequest('tool', { name: call.name, arguments: call.arguments, labels, full: true, ...(call.heard ? { request: call.heard } : {}) });
    if (r.error) return `Not done: ${r.error}`;
    const notes = (r.rejected || []).map((x) => `Not done: ${x}`);
    if (!r.proposals || !r.proposals.length) return notes.join(' ') || 'Not done: that change could not be prepared.';
    // One spoken request makes at most three changes: one call can hold two (a goal renamed and archived).
    const room = Number.isFinite(call.allowance) ? Math.max(0, call.allowance) : r.proposals.length;
    const over = r.proposals.slice(room).map((p) => `Not done: ${p.summary}. Up to 3 changes at a time by voice: ask me for the rest.`);
    r.proposals = r.proposals.slice(0, room);
    notes.push(...over);
    if (!r.proposals.length) return notes.join(' ');
    const outcomes = await AiAssistant.applyLive(r.proposals, guard);
    // The change said the request asked for more (for example a rename as well): tell Orion to do that part now.
    const more = r.proposals.map((p) => p.leftover).filter(Boolean).map((t) => `Your own note says the request might also ask for: ${JSON.stringify(t)}. The note may be wrong: only if the user's own words clearly asked for that and it isn't done yet in this conversation, do it now with the right tool; otherwise don't.`);
    const output = [...outcomes.map((o) => (o.outcome === 'applied' ? `Done: ${o.summary}.`
      : o.outcome === 'review' ? `Waiting on screen for the user to confirm: ${o.summary}.` : `Not done: ${o.summary}. ${o.reason || ''}`)), ...notes, ...more].join(' ');
    return { output, changes: outcomes.filter((o) => o.outcome === 'applied' || o.outcome === 'review').length };
  }

  // Returns 'ok' (live call running), 'stop' (a message was shown) or 'fallback' (use the classic voice instead).
  async function initLive() {
    try {
      S.ctx = new AudioContext();
      await S.ctx.resume();
      S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      stopAudio(); startBtn.disabled = false;
      showCaption(e && e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it from the address bar, then press Start again.'
        : `I couldn't start the microphone (${e && e.message ? e.message : 'unknown error'}).`, 8000);
      setState('error');
      return 'stop';
    }
    S.source = S.ctx.createMediaStreamSource(S.stream);
    S.micAnalyser = S.ctx.createAnalyser(); S.micAnalyser.fftSize = 1024; S.source.connect(S.micAnalyser);
    S.micBuf = new Float32Array(S.micAnalyser.fftSize);
    S.outAnalyser = S.ctx.createAnalyser(); S.outAnalyser.fftSize = 1024; S.outAnalyser.smoothingTimeConstant = 0.6;
    S.outBuf = new Float32Array(S.outAnalyser.fftSize);
    const audio = new Audio(); audio.autoplay = true; S.liveAudio = audio;
    S.engine = 'live';
    const call = OrionLive.create({
      request: liveRequest,
      onState: (st) => {
        if (S.engine !== 'live' || !S.active) return;
        if (S.muted && (st === 'listening' || st === 'hearing')) st = 'muted';
        S.playing = st === 'speaking' ? true : null;
        setState(st);
      },
      onCaption: (text, final) => { if (S.engine !== 'live') return; showCaption(text); if (final) fadeCaption(4000); },
      onRemoteStream: (stream) => { audio.srcObject = stream; try { S.ctx.createMediaStreamSource(stream).connect(S.outAnalyser); } catch { /* no level meter */ } },
      onTool: liveTool,
      onEnded: (message) => { if (S.engine === 'live' && S.active) { end(); if (message) showCaption(message, 8000); } },
      log: note,
    });
    S.live = call;
    S.active = true; S.session++; S.muted = false; setMicButton();
    root.classList.add('is-live'); startBtn.hidden = true; controls.hidden = false; dock();
    try {
      await call.start(S.stream, V.greeting(greetingInfo()));
      return 'ok';
    } catch (e) {
      // Not started: undo the live setup.
      S.live = null; S.engine = 'classic'; S.playing = null; S.liveAudio = null;
      S.active = false; root.classList.remove('is-live'); startBtn.hidden = false; controls.hidden = true; dock();
      stopAudio();
      if (e && e.fallback) return 'fallback';
      if (e && (e.limit === 'confirm_email' || e.limit === 'signup_required' || e.limit === 'ai_off')) window.AiAccess?.explain(e.limit);
      showCaption(e && e.message ? e.message : "Orion's live voice isn't available right now.", 8000);
      setState('error');
      return 'stop';
    }
  }

  // ---------- listening ----------
  const canListen = () => S.active && !S.muted && (S.state === 'listening' || S.state === 'hearing');
  function listen() {
    if (!S.active) return;
    if (S.muted) { setState('muted'); return; }
    S.vad && S.vad.reset(); S.recording = null;
    setState('listening');
  }

  function outputLevel() {
    if (S.playing && S.outAnalyser) { S.outAnalyser.getFloatTimeDomainData(S.outBuf); return V.levelDb(S.outBuf); }
    if (window.speechSynthesis && speechSynthesis.speaking) return -30; // built-in voice: level unknown, assume moderate
    return -100;
  }

  function onSamples(chunk) {
    const db = V.levelDb(chunk);
    S.micDb = db;
    if (++S.chunks === 1) note(`microphone data flowing (${chunk.length} samples per block at ${S.rate} Hz)`);
    if (!S.active || S.muted) { S.preroll = []; S.recording = null; return; }
    S.preroll.push(chunk); if (S.preroll.length > PREROLL_CHUNKS) S.preroll.shift();
    const now = performance.now();
    // While Orion talks or is working on an answer, listen for the user cutting in
    // (ignoring Orion's own voice coming back through the mic). Speaking again replaces the question.
    if ((S.state === 'speaking' || (S.state === 'thinking' && S.expecting)) && !S.awaitingReview) {
      S.outDb = outputLevel();
      const e = S.bargeVad.push(V.bargeLevel(db, S.outDb), now);
      if (e === 'start') interrupt(now);
      return;
    }
    if (!canListen()) { S.recording = null; return; }
    if (S.recording) S.recording.push(chunk);
    const event = S.vad.push(db, now);
    if (event) note(`speech detector: ${event} (level ${Math.round(db)} dB, floor ${Math.round(S.vad.floor)} dB)`);
    if (event === 'start') { S.recording = S.preroll.slice(); setState('hearing'); }
    else if (event === 'discard') { S.recording = null; setState('listening'); }
    else if (event === 'end' || event === 'max') { const chunks = S.recording || []; S.recording = null; transcribe(chunks, now); }
  }

  // The user started talking over Orion: stop speaking and the reply, and start recording what they say.
  function interrupt(now) {
    note('interrupted by the user');
    S.request++; // the reply being interrupted, and any change it would make by itself, is no longer wanted
    S.expecting = false;
    cancelSpeech();
    fadeCaption(600);
    try { AiAssistant.cancel(); } catch { /* nothing streaming */ }
    S.replyDone = true;
    S.bargeVad.reset();
    S.recording = S.preroll.slice();
    S.vad.forceStart(now);
    setState('hearing');
  }

  // "Undo", "undo that", "take that back"... handled here, without asking the AI, so it is instant.

  async function undoByVoice(guard) {
    setState('thinking');
    const r = await AiAssistant.undoLastVoiceChange(guard);
    if (!S.active || r.cancelled) return;
    if (r.ok) say(`Done. I undid that: ${V.speakable(r.summary)}.`, 'listen');
    else if (r.reason === 'nothing') say("There's nothing I've changed by voice to undo. You can undo other changes from the chat.", 'listen');
    else say(`I couldn't undo that. ${r.reason}`, 'listen');
  }

  // Done talking: send what was heard so far, right now.
  function finishTurn() {
    if (S.engine === 'live') { S.live?.done(); return; }
    if (S.state !== 'hearing' || !S.recording) return;
    note('turn ended by the Done button');
    const chunks = S.recording; S.recording = null; S.vad.reset();
    transcribe(chunks, performance.now());
  }
  async function transcribe(chunks, endedAt) {
    setState('thinking');
    S.turn = { ended: endedAt };
    // A clip is only sent on while nothing has stopped it since: not End (or End then Start), not Stop talking,
    // not the user talking over Orion. The same check guards any small change the reply would apply.
    const mySession = S.session, myRequest = S.request;
    const stillWanted = () => S.active && S.session === mySession && S.request === myRequest;
    try {
      const length = chunks.reduce((n, c) => n + c.length, 0), all = new Float32Array(length);
      let offset = 0; for (const c of chunks) { all.set(c, offset); offset += c.length; }
      const wav = V.encodeWav(V.downsample(all, S.rate));
      const { data: { session } } = await client.auth.getSession();
      if (!stillWanted()) return;
      if (!session) { say('Please log in again.', 'mute'); return; }
      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-transcribe`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'audio/wav' }, body: wav,
      });
      const data = await res.json().catch(() => ({}));
      if (!stillWanted()) return;
      if (S.turn) S.turn.heard = performance.now();
      if (!res.ok) {
        say(data.error || "I couldn't hear that clearly. Please try again.", data.limit ? 'mute' : 'listen');
        if (/^guest/.test(String(data.limit || ''))) window.GuestUpgrade?.open(); // out of free messages: offer to save the planner
        else if (data.limit === 'signup_required' || data.limit === 'confirm_email') window.AiAccess?.explain(data.limit);
        return;
      }
      const text = String(data.text || '').trim();
      if (text.replace(/[^a-z0-9]/gi, '').length < 2) { listen(); return; }
      note(`heard ${text.length} characters`);
      if (V.isUndoCommand(text)) { undoByVoice(stillWanted); return; } // "Undo?", "Can you undo that, Orion?", "Take that back" 
      S.expecting = true; S.sentences = null; S.spokeThisReply = 0; S.replyDone = false; S.after = 'listen';
      if (!AiAssistant.send(text, { voice: true, isActive: stillWanted })) { S.expecting = false; say("I'm still finishing your last request. One moment.", 'listen'); }
    } catch (e) {
      console.error('Orion transcription failed:', e);
      if (stillWanted()) say("I couldn't reach the voice service just now. Please try again.", 'listen');
    }
  }

  // ---------- speaking ----------
  function chooseBrowserVoice() { S.browserVoice = V.pickVoice(window.speechSynthesis ? speechSynthesis.getVoices() : []); }
  if (window.speechSynthesis) speechSynthesis.addEventListener?.('voiceschanged', chooseBrowserVoice);

  // All sentences of a finished text: the ones complete so far plus the last one.
  function sentencesOf(text) { const q = V.createSentenceQueue(); return [...q.feed(text), ...q.flush()]; }

  // Speaks system text (greeting, errors), then listens or mutes. Added after anything already being said.
  function say(text, after) {
    S.after = after || 'listen'; S.replyDone = true;
    const parts = sentencesOf(text);
    if (!parts.length) { if (!S.speaking) afterSpeech(); return; }
    parts.forEach(enqueue);
  }

  // Each sentence starts generating as soon as it arrives, so the next one is ready while the current one plays.
  function enqueue(sentence) {
    S.queue.push({ text: sentence, audio: synthesize(sentence) });
    if (!S.speaking) speakNext();
  }

  async function speakNext() {
    clearTimeout(S.watchdog);
    if (!S.active) return;
    const item = S.queue.shift();
    if (!item) { S.speaking = false; if (S.replyDone) { if (!S.textReply) fadeCaption(); afterSpeech(); } else setState('thinking'); return; }
    S.speaking = true; S.spokeThisReply++;
    if (S.spokeThisReply === 1) S.textReply = ''; // a new reply: start its text fresh
    const generation = S.generation;
    const audio = await item.audio;
    if (!S.active || generation !== S.generation) return; // stopped or interrupted while it was being generated
    const line = V.speakable(item.text);
    // Once part of this reply had to be shown as text, the rest is added to it, so nothing disappears before it can be read.
    if (S.textReply) { S.textReply += ' ' + line; showCaption(S.textReply, Math.max(8000, S.textReply.length * 70)); }
    else showCaption(line);
    if (audio && S.ctx) playSamples(item.text, audio); else speakWithBrowser(item.text);
  }

  function markFirstAudio(how) {
    if (!S.turn || S.turn.firstAudio) return;
    S.turn.firstAudio = performance.now();
    const t = S.turn, r = (a, b) => (a && b ? Math.round(b - a) : null);
    const entry = { hearMs: r(t.ended, t.heard), thinkMs: r(t.heard, t.firstText), voiceMs: r(t.firstText, t.firstAudio), totalMs: r(t.ended, t.firstAudio), voice: how };
    S.timings.push(entry); if (S.timings.length > 10) S.timings.shift();
    note(`reply started ${entry.totalMs} ms after you stopped (hearing ${entry.hearMs}, thinking ${entry.thinkMs}, voice ${entry.voiceMs})`);
  }

  function playSamples(text, audio) {
    const buffer = S.ctx.createBuffer(1, audio.samples.length, audio.rate);
    buffer.copyToChannel(audio.samples, 0);
    const node = S.ctx.createBufferSource();
    node.buffer = buffer; node.connect(S.outAnalyser);
    S.playing = node;
    setState('speaking'); S.bargeVad.reset(); markFirstAudio(`kokoro/${S.tts.device}`);
    note(`speaking (natural voice, generated in ${audio.ms} ms): ${text.slice(0, 40)}`);
    node.onended = () => { if (S.playing !== node) return; S.playing = null; speakNext(); };
    node.start();
  }

  function speakWithBrowser(sentence) {
    if (!window.speechSynthesis || !S.browserVoice) { showAsText(sentence); return; }
    setState('speaking'); S.bargeVad.reset(); markFirstAudio('browser');
    const u = new SpeechSynthesisUtterance(sentence);
    if (S.browserVoice) u.voice = S.browserVoice;
    u.rate = 1.02;
    u.onboundary = () => { S.pulse = 1; };
    u.onstart = () => { S.pulse = 1; note(`speaking (backup voice): ${sentence.slice(0, 40)}`); };
    let finished = false;
    const generation = S.generation; // events that arrive after an interruption belong to the old reply: ignore them
    const next = () => { if (finished || generation !== S.generation) return; finished = true; speakNext(); };
    // The sentence couldn't be spoken: show it as text instead of skipping it.
    const asText = () => { if (finished || generation !== S.generation) return; finished = true; showAsText(sentence); };
    u.onend = next;
    u.onerror = (ev) => {
      if (ev && /interrupted|canceled/.test(ev.error || '')) { next(); return; } // stopped on purpose (barge-in, Stop)
      // Not allowed (no tap yet, some phones) or no speech engine: switch to text for the rest of this session.
      if (ev && /not-allowed|synthesis-unavailable|audio-hardware/.test(ev.error || '')) { S.browserVoice = null; note(`browser voice unavailable: ${ev.error}`); }
      asText();
    };
    // Some browsers occasionally never fire "end"; after a generous estimate, show the sentence as text and move on.
    S.watchdog = setTimeout(asText, 2500 + sentence.length * 90);
    speechSynthesis.speak(u);
  }

  // No voice to speak with: keep the whole reply on screen (longer than a spoken caption) and carry on.
  function showAsText(sentence) {
    const line = V.speakable(sentence);
    if (!S.textReply.endsWith(line)) S.textReply = (S.textReply ? S.textReply + ' ' : '') + line; // not twice if already added
    if (!S.textNoted) {
      S.textNoted = true; note('no on-device browser voice: replies are shown as text');
      S.textReply = "(This device can't speak Orion's replies, so they're shown here. For speech, download the natural voice in your profile, under Voice Assistant.) " + S.textReply;
    }
    markFirstAudio('text');
    showCaption(S.textReply, Math.max(8000, S.textReply.length * 70));
    if (!S.queue.length && S.replyDone) { S.speaking = false; afterSpeech(); return; }
    speakNext();
  }

  function cancelSpeech() {
    S.generation++; // anything still being generated for the old reply is dropped
    if (S.tts.worker) S.tts.worker.postMessage({ type: 'cancel', generation: S.generation });
    clearTimeout(S.watchdog);
    S.queue = []; S.speaking = false;
    if (S.playing) { const n = S.playing; S.playing = null; try { n.onended = null; n.stop(); } catch { /* already stopped */ } }
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch { /* nothing to cancel */ }
  }

  function afterSpeech() {
    if (!S.active) return;
    if (S.awaitingReview) { setState('review'); return; }
    if (S.after === 'mute') { setMuted(true); return; }
    // A short pause lets the room go quiet so the end of Orion's own voice isn't heard as speech.
    setTimeout(() => { if (S.active && !S.speaking && S.replyDone && !S.awaitingReview) listen(); }, 250);
  }

  // Replies from the assistant, as they stream in. Only replies to Orion's own requests are spoken.
  window.addEventListener('ai-reply-delta', (e) => {
    if (!S.active || !S.expecting) return;
    if (S.turn && !S.turn.firstText && e.detail.text.trim()) S.turn.firstText = performance.now();
    if (!S.sentences) S.sentences = V.createSentenceQueue();
    S.sentences.feed(e.detail.text).forEach(enqueue);
  });
  window.addEventListener('ai-reply-done', (e) => {
    if (!S.active || !S.expecting || e.detail.interrupted) return;
    S.expecting = false;
    if (S.turn && !S.turn.firstText) S.turn.firstText = performance.now();
    // Only changes that open the review popup make Orion wait; small spoken changes apply straight away.
    S.awaitingReview = (e.detail.reviews ?? e.detail.proposals) > 0;
    const parts = S.sentences ? S.sentences.flush() : [];
    if (!S.sentences || (!S.spokeThisReply && !parts.length)) parts.push(...sentencesOf(e.detail.text));
    S.sentences = null; S.replyDone = true; S.after = 'listen';
    if (parts.length) parts.forEach(enqueue); else if (!S.speaking) afterSpeech();
  });
  // A small change made by voice: if it didn't go through, say so (the reply already said what was being done).
  window.addEventListener('ai-change-applied', (e) => {
    if (!S.active || S.engine === 'live') return;
    if (e.detail.ok && e.detail.noUndo) say("It's done, but I couldn't save an undo for it, so saying undo won't reverse it.", 'listen');
    else if (!e.detail.ok) say(`Sorry, that change didn't go through. ${e.detail.reason || ''}`, 'listen');
  });
  // "Where is my ... task?" by the classic voice: say where it is (the page is already showing it).
  window.addEventListener('orion-found', (e) => {
    if (!S.active || S.engine === 'live' || !e.detail?.spoken) return;
    say(V.speakable(e.detail.spoken), 'listen');
  });
  // After the review popup (deletions, guessed days): say what happened instead of going quiet.
  window.addEventListener('ai-review-done', (e) => {
    if (!S.awaitingReview) return;
    S.awaitingReview = false;
    const r = (e.detail?.results || []).at(-1);
    if (S.active && r) {
      const line = r.outcome === 'applied' ? `Done. ${V.speakable(r.summary)}.`
        : r.outcome === 'archived' ? "Done. I archived it instead, so its history is kept."
        : r.outcome === 'failed' ? `That didn't go through. ${r.reason || ''}`
        : "Okay, I left it as it was.";
      say(line, 'listen');
      return;
    }
    if (S.active && !S.speaking) listen();
  });

  // "That's wrong, do X instead": the last spoken change was undone; now ask again for the corrected version (as a new
  // request, so it is planned against the planner after the undo). Nothing is resent if voice mode was stopped meanwhile.
  window.addEventListener('ai-undo-done', (e) => {
    const d = e.detail || {};
    if (!S.active || d.cancelled) return;
    if (!d.ok) {
      say(d.reason === 'nothing' ? "There's no change from this conversation for me to undo." : `I couldn't undo that. ${d.reason}`, 'listen');
      return;
    }
    if (!d.redoText) { say('Undone.', 'listen'); return; }
    const mySession = S.session, myRequest = S.request;
    const stillWanted = () => S.active && S.session === mySession && S.request === myRequest;
    const started = performance.now();
    (function sendWhenQuiet() {
      if (!stillWanted()) return;
      // Let Orion finish its current sentence first, then send the correction.
      if ((S.speaking || AiAssistant.busy) && performance.now() - started < 10000) { setTimeout(sendWhenQuiet, 200); return; }
      S.expecting = true; S.sentences = null; S.spokeThisReply = 0; S.replyDone = false; S.after = 'listen';
      setState('thinking');
      if (!AiAssistant.send(d.redoText, { voice: true, isActive: stillWanted, afterUndo: true })) { S.expecting = false; say("I undid it. Please tell me again what you'd like instead.", 'listen'); }
    })();
  });

  // ---------- controls ----------
  function setMicButton() {
    micBtn.setAttribute('aria-pressed', String(S.muted));
    const text = S.muted ? 'Unmute microphone' : 'Mute microphone';
    micBtn.title = text; micBtn.setAttribute('aria-label', text);
    micBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${S.muted ? ICONS.micOff : ICONS.mic}</svg>`;
  }
  function setMuted(on) {
    S.muted = on; setMicButton();
    if (S.engine === 'live') { S.live?.mute(on); setState(on ? 'muted' : 'listening'); return; }
    if (on) { S.recording = null; if (!S.speaking && S.state !== 'thinking') setState('muted'); }
    else if (!S.speaking && S.state !== 'thinking' && !S.awaitingReview) listen();
  }
  startBtn.addEventListener('click', (e) => { e.stopPropagation(); unlockSpeech(); init(); });
  function unlockSpeech() {
    try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* no speech */ }
  }
  strip.addEventListener('click', (e) => { if (!S.active && !e.target.closest('button')) init(); });
  micBtn.addEventListener('click', () => setMuted(!S.muted));
  stopBtn.addEventListener('click', () => { if (S.engine === 'live') { S.live?.stop(); fadeCaption(600); return; } S.request++; cancelSpeech(); try { AiAssistant.cancel(); } catch { /* nothing streaming */ } S.expecting = false; S.replyDone = true; fadeCaption(600); afterSpeech(); });
  endBtn.addEventListener('click', end);
  doneBtn.addEventListener('click', (e) => { e.stopPropagation(); finishTurn(); });

  // Voice choice lives in Settings.
  const settingsCard = document.querySelector('#settings-view .settings-card');
  if (settingsCard) {
    const box = el('div', 'orion-voice-settings');
    const label = el('label', '', 'Orion voice'); label.style.display = 'block';
    const voiceSelect = el('select'); voiceSelect.id = 'orion-voice';
    VOICES.forEach(([id, text]) => { const o = el('option', '', text); o.value = id; voiceSelect.append(o); });
    voiceSelect.value = VOICES.some(v => v[0] === S.tts.voice) ? S.tts.voice : 'bm_george';
    label.htmlFor = 'orion-voice';
    const off = el('button', 'text-button', 'Turn Off Voice on This Device'); off.type = 'button';
    const naturalRow = el('div', 'orion-natural-row');
    naturalStatus = el('p', 'muted small');
    naturalSettingsBtn = el('button', 'primary', 'Download Natural Voice'); naturalSettingsBtn.type = 'button';
    naturalSettingsBtn.addEventListener('click', enableNatural);
    naturalRow.append(naturalStatus, naturalSettingsBtn);
    const voiceBody = el('div', 'group-body');
    box.append(el('h2', '', 'Voice Assistant'), voiceBody);
    const modeLabel = el('label', '', 'Conversation mode'); modeLabel.htmlFor = 'orion-engine';
    const modeSelect = el('select'); modeSelect.id = 'orion-engine';
    [['live', 'Live (most natural; you can interrupt any time)'], ['classic', 'Classic']].forEach(([v, t]) => { const o = el('option', '', t); o.value = v; modeSelect.append(o); });
    modeSelect.value = stored(ENGINE, 'live') === 'classic' ? 'classic' : 'live';
    modeSelect.addEventListener('change', () => { try { localStorage.setItem(ENGINE, modeSelect.value); } catch { /* storage blocked */ } if (S.active) end(); });
    const modeNote = el('p', 'muted small', 'Live uses OpenAI\'s realtime voice and counts toward your daily voice time. The natural voice download and voice choice below are for Classic mode.');
    voiceBody.append(modeLabel, modeSelect, modeNote);
    // Orion's orb moves around the screen by default; some people prefer it to stay put.
    const roamRow = el('label', 'settings-row switch-row'); roamRow.htmlFor = 'orion-roam';
    const roamText = el('span', '', 'Orion moves around'); roamText.append(el('small', 'muted', 'The orb moves to an empty part of the screen when it would cover something, and goes to what Orion is showing you. Off: it stays at the bottom.'));
    const roamSwitch = el('input', 'switch'); roamSwitch.type = 'checkbox'; roamSwitch.id = 'orion-roam'; roamSwitch.setAttribute('role', 'switch');
    roamSwitch.checked = stored('gp-orion-roam', 'on') !== 'off';
    roamSwitch.addEventListener('change', () => { try { if (roamSwitch.checked) localStorage.removeItem('gp-orion-roam'); else localStorage.setItem('gp-orion-roam', 'off'); } catch { /* storage blocked */ } window.dispatchEvent(new Event('orion-roam-change')); });
    roamRow.append(roamText, roamSwitch);
    voiceBody.append(roamRow);
    voiceBody.append(
      el('p', 'muted', "Orion's natural voice sounds much better. It is a one-time download (about 90-300 MB) and then runs on this device. Until then Orion uses your device's built-in voice, or shows replies as text if your device has none. Your microphone audio is turned into text and never stored."),
      naturalRow, label, voiceSelect, off);
    settingsCard.append(box);
    voiceSelect.addEventListener('change', () => {
      S.tts.voice = voiceSelect.value;
      try { localStorage.setItem(VOICE_PREF, S.tts.voice); } catch { /* storage blocked */ }
      if (S.active && !S.speaking && !S.expecting) say('This is how I sound now.', 'listen');
    });
    off.addEventListener('click', () => {
      try { localStorage.setItem(FLAG, 'off'); } catch { /* storage blocked */ }
      if (S.active) end();
      stopDocking(); stopLoop(); root.remove(); box.remove(); document.documentElement.classList.remove('orion-floating');
    });
  }

  function greetingInfo() {
    try {
      const d = today();
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: db.timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      const tasksLeft = orderedOccurrences(d).filter(o => ['pending', 'missed'].includes(o.status)).length;
      const checkinsDue = db.data.goals.filter(g => g.goal_type === 'avoidance' && g.status === 'active' && g.start_date <= d &&
        !C.pausedOn(d, periodRows(g.id), db.timezone) && !db.data.avoidance_checkins.some(c => c.goal_id === g.id && c.checkin_date === d)).length;
      const shown = (document.getElementById('account-name')?.textContent || '').trim();
      return { name: shown === 'Your workspace' ? '' : shown, hour, tasksLeft, checkinsDue };
    } catch { return { name: '', hour: new Date().getHours(), tasksLeft: 0, checkinsDue: 0 }; }
  }

  // ---------- the moving voice display ----------
  // One round orb, no status words. Inside, soft light flows slowly. It swells with your voice while you talk. While Orion
  // talks, the light inside flows a little faster (subtle) and gold waves ripple out around it with its voice (obvious).
  const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Colours: the orb's base from top to bottom, then the lights that drift inside it, then the glow (r,g,b).
  const ORB = {
    gold: { base: ['#F4C542', '#EFB534', '#E8A92E'], lights: ['255,246,220', '201,112,6', '255,214,92', '240,140,84'], glow: '232,170,40' },
    grey: { base: ['#C9C9D0', '#BDBDC5', '#B2B2BA'], lights: ['250,250,252', '120,120,130', '215,215,222', '160,160,170'], glow: '150,150,160' },
    red: { base: ['#EE7A68', '#E56A57', '#DB5E4B'], lights: ['255,236,230', '160,35,20', '250,150,120', '235,95,70'], glow: '215,69,51' },
  };
  let userLevel = 0, aiLevel = 0, flow = 0, lastNow = 0, lastRing = 0;
  const rings = [];
  const clamp = (x) => Math.max(0, Math.min(1, x));

  function draw(now) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Drawn at 2-3x the screen's pixels, so the edge and the glow stay smooth even when it grows.
    const dpr = Math.min(3, Math.max(2, (window.devicePixelRatio || 1) * 1.5)), w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d'), still = reducedMotion(), st = S.state;
    const dt = Math.min(0.1, lastNow ? (now - lastNow) / 1000 : 0); lastNow = now;

    // Your loudness (from just above the room's background, never below -58 dB) and Orion's.
    if (S.engine === 'live' && S.micAnalyser && S.micBuf) { S.micAnalyser.getFloatTimeDomainData(S.micBuf); S.micDb = V.levelDb(S.micBuf); }
    let you = 0, ai = 0;
    if ((st === 'hearing' || st === 'listening') && S.micAnalyser && !S.muted) {
      const from = Math.max((S.vad ? S.vad.floor : -60) + 6, -58);
      you = clamp((S.micDb - from) / 40) * (st === 'listening' ? 0.7 : 1);
    } else if (st === 'speaking') {
      ai = S.playing && S.outAnalyser ? clamp((outputLevel() + 48) / 30) : (0.35 + 0.45 * S.pulse) * (0.75 + 0.25 * Math.sin(now / 140)); // backup voice: no audio to read
    }
    S.pulse *= 0.92;
    const ease = (cur, to, up, down) => cur + (to - cur) * (still ? 0.08 : to > cur ? up : down);
    userLevel = ease(userLevel, you, 0.35, 0.1);
    aiLevel = ease(aiLevel, ai, 0.3, 0.08);
    root.style.setProperty('--level', Math.max(userLevel, aiLevel).toFixed(3));

    const pal = st === 'error' ? ORB.red : (st === 'muted' || st === 'off') ? ORB.grey : ORB.gold;
    const quiet = st === 'muted' || st === 'off' || st === 'error';
    const busy = st === 'thinking' || st === 'starting';
    // The light inside flows slowly, a little faster while Orion works on an answer or talks.
    if (!still) flow += dt * (quiet ? 0.12 : 0.28 + (busy ? 0.35 : 0) + aiLevel * 0.9 + userLevel * 0.3);
    const size = Math.min(w, h), cx = w / 2, cy = h / 2;
    const breathe = still || quiet ? 0 : 0.006 * Math.sin(now / 1000 * 1.6);
    const R = size * ((quiet ? 0.18 : 0.2) + breathe + 0.075 * userLevel + 0.015 * aiLevel);

    g.clearRect(0, 0, w, h);

    // Outside: a soft glow, and waves rippling out while Orion talks.
    const glowR = R * (1.18 + 0.3 * Math.max(userLevel, aiLevel));
    const halo = g.createRadialGradient(cx, cy, R * 0.9, cx, cy, glowR);
    halo.addColorStop(0, `rgba(${pal.glow},${quiet ? 0.12 : 0.22 + 0.25 * Math.max(userLevel, aiLevel)})`); halo.addColorStop(1, `rgba(${pal.glow},0)`);
    g.fillStyle = halo; g.beginPath(); g.arc(cx, cy, glowR, 0, Math.PI * 2); g.fill();
    if (!still && st === 'speaking' && aiLevel > 0.12 && now - lastRing > 520 - 260 * aiLevel) { rings.push({ born: now, strength: 0.4 + 0.6 * aiLevel }); lastRing = now; }
    const LIFE = 1700;
    for (let i = rings.length - 1; i >= 0; i--) {
      const age = (now - rings[i].born) / LIFE;
      if (age >= 1 || still) { rings.splice(i, 1); continue; }
      const k = 1 - Math.pow(1 - age, 2.2); // fast out, then gliding
      g.beginPath(); g.arc(cx, cy, R * (1.04 + 0.95 * k), 0, Math.PI * 2);
      g.strokeStyle = `rgba(${pal.glow},${(rings[i].strength * 0.8 * Math.pow(1 - age, 1.5)).toFixed(3)})`;
      g.lineWidth = size * 0.016 * (1 - age * 0.6);
      g.stroke();
    }

    // Inside: a clean circle filled with slowly flowing light.
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    const base = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    base.addColorStop(0, pal.base[0]); base.addColorStop(0.7, pal.base[1]); base.addColorStop(1, pal.base[2]);
    g.fillStyle = base; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    // Four soft lights drift on slow, different paths, so the inside never repeats exactly.
    const paths = [[0.9, 1.3, 0.0, 0.7], [1.1, 0.7, 2.1, 0.8], [0.6, 1.0, 4.2, 0.75], [1.3, 0.9, 1.0, 0.65]];
    for (let i = 0; i < 4; i++) {
      const [fx, fy, ph, rad] = paths[i];
      const x = cx + R * 0.6 * Math.sin(flow * fx + ph), y = cy + R * 0.6 * Math.cos(flow * fy + ph * 1.3);
      const lr = R * rad * (1 + 0.15 * Math.sin(flow * 1.7 + i));
      const light = g.createRadialGradient(x, y, 0, x, y, lr);
      const a = [0.8, 0.55, 0.6, 0.45][i];
      light.addColorStop(0, `rgba(${pal.lights[i]},${a})`); light.addColorStop(1, `rgba(${pal.lights[i]},0)`);
      g.fillStyle = light; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    }
    // A thin light along the rim gives it depth without a shiny "egg" highlight.
    g.restore();
    g.beginPath(); g.arc(cx, cy, R - size * 0.002, 0, Math.PI * 2);
    g.strokeStyle = `rgba(${pal.glow},0.35)`; g.lineWidth = size * 0.004; g.stroke();
  }
  function loop(now) { S.raf = requestAnimationFrame(loop); if (!document.hidden) draw(now); }
  // Always running (it does nothing while the orb is hidden). With Reduce motion the orb still grows with the voice,
  // which tells you Orion hears you, but without the ripple, breathing or drifting light.
  function startLoop() { if (!S.raf) S.raf = requestAnimationFrame(loop); }
  function stopLoop() { if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0; }
  startLoop();
  // Once the planner has loaded: load the natural voice only if the person chose it and its files are still cached.
  const waitForPlanner = setInterval(() => {
    if (typeof initialized !== 'undefined' && initialized && !ui.busy) { clearInterval(waitForPlanner); if (!liveWanted() || window.AiAccess?.state !== 'ok') maybeLoadNatural(); }
  }, 500);

  // Read-only diagnostics, for troubleshooting from the browser console (Orion.debug).
  window.Orion = {
    get state() { return S.state; }, get active() { return S.active; }, start: init, end,
    get engine() { return S.engine; },
    // Diagnostics: type into a live call as if it had been said.
    sendText(text) { if (S.engine === 'live' && S.live) S.live.sendText(text); },
    get debug() {
      return { micDb: Math.round(S.micDb), floor: S.vad ? Math.round(S.vad.floor) : null, voiceModel: `${S.tts.state}${S.tts.device ? ' on ' + S.tts.device : ''}`,
        voice: S.tts.voice, backupVoice: S.browserVoice ? S.browserVoice.name : null, timings: S.timings.slice(), log: S.log.slice() };
    },
  };
})();
