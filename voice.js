/* Orion voice mode (Phase 3). Hands-free conversation with the planner assistant, like a phone voice assistant:
   it listens, answers in a natural voice, and stops talking as soon as you start.
   Lives in a slim voice strip in the top bar; only Orion's words are shown, as a caption under it.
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
  };
  const note = (text) => { S.log.push(`${(performance.now() / 1000).toFixed(1)}s ${text}`); if (S.log.length > 40) S.log.shift(); };
  const PREROLL_CHUNKS = 48; // about 1 s kept from before speech is detected, so the first words aren't cut off (even when cutting in)
  const LABELS = { off: 'Voice assistant', starting: 'Starting…', listening: 'Listening', hearing: 'Hearing you', thinking: 'Thinking', speaking: 'Speaking', muted: 'Mic off', review: 'Check the screen', error: 'Try again' };

  // ---------- interface: a voice strip in the top bar, between the page name and the buttons ----------
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const ICONS = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    micOff: '<path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
    end: '<path d="M18 6 6 18M6 6l12 12"/>',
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
  const stateText = el('span', 'orion-state', LABELS.off); stateText.setAttribute('role', 'status');
  const startBtn = el('button', 'orion-start'); startBtn.type = 'button';
  // A gold badge with three voice bars (Flowly's rounded square), then the label. Fixed markup, no user content.
  startBtn.innerHTML = '<span class="orion-start-icon" aria-hidden="true"><i></i><i></i><i></i></span><span class="orion-start-label">Talk to Orion</span>';
  startBtn.title = 'Start Orion. It uses your microphone; audio is turned into text and never stored.';
  const controls = el('div', 'orion-controls');
  const doneBtn = iconButton('done', 'Done talking'), micBtn = iconButton('mic', 'Mute'), stopBtn = iconButton('stop', 'Stop reply'), endBtn = iconButton('end', 'End voice session');
  micBtn.setAttribute('aria-pressed', 'false');
  doneBtn.classList.add('orion-done');
  controls.append(doneBtn, micBtn, stopBtn, endBtn); controls.hidden = true; stopBtn.hidden = true; doneBtn.hidden = true;
  const naturalBtn = el('button', 'orion-natural', 'Natural voice'); naturalBtn.type = 'button';
  naturalBtn.title = "Download Orion's natural voice for a much better experience (one time, about 90-300 MB; it then runs on this device).";
  strip.append(core, name, canvas, stateText, startBtn, naturalBtn, controls);
  // Only Orion's words are shown: the sentence it is saying right now.
  const caption = el('div', 'orion-caption'); const captionText = el('p'); caption.append(captionText);
  caption.setAttribute('aria-live', 'polite');
  root.append(strip, caption);
  const goHome = () => topbar.insertBefore(root, topbar.querySelector('.actions'));
  goHome();
  // Native modal dialogs make everything outside them inert, and the phone chat sheet covers the toolbar, so the voice
  // controls follow the top-most open surface (so the microphone can always be muted or ended).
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
    const coversToolbar = typeof matchMedia === 'function' && matchMedia('(max-width: 1279px)').matches;
    let target = null;
    if (top) target = dockTarget(top);
    else if (panel && !panel.hidden && coversToolbar) target = panel.querySelector('.ai-panel-header');
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    if (target) {
      if (root.parentElement !== target) {
        const close = target.querySelector(':scope > button.icon-button');
        if (close) target.insertBefore(root, close); else target.append(root);
      }
    } else if (root.parentElement !== topbar) goHome();
    root.classList.toggle('is-docked', Boolean(target));
    if (focused && document.activeElement !== focused) focused.focus();
  }
  let docking = true;
  const dockObserver = new MutationObserver(() => { if (docking) dock(); });
  dockObserver.observe(document.body, { attributes: true, attributeFilter: ['open', 'hidden'], subtree: true });
  const dockQuery = typeof matchMedia === 'function' ? matchMedia('(max-width: 1279px)') : null;
  const onDockQuery = () => { if (docking) dock(); };
  dockQuery?.addEventListener?.('change', onDockQuery);
  // Turning voice off on this device stops the docking for good (Orion must not come back).
  const stopDocking = () => { docking = false; dockObserver.disconnect(); dockQuery?.removeEventListener?.('change', onDockQuery); };

  function setState(state, text) {
    S.state = state;
    root.dataset.state = state;
    stateText.textContent = text || LABELS[state] || '';
    stopBtn.hidden = !(state === 'speaking' || state === 'thinking');
    doneBtn.hidden = state !== 'hearing';
    clearTimeout(S.longTurnTimer);
    // A long turn in a noisy place: point out that tapping Done sends it now.
    if (state === 'hearing') S.longTurnTimer = setTimeout(() => { if (S.state === 'hearing') showCaption('Still listening. Tap Done when you have finished.', 5000); }, 9000);
    if (reducedMotion()) draw(performance.now());
  }
  let captionTimer = 0;
  function showCaption(text, holdMs) {
    clearTimeout(captionTimer);
    if (!text) { caption.classList.remove('is-shown'); return; }
    captionText.textContent = text; caption.classList.add('is-shown');
    if (holdMs) captionTimer = setTimeout(() => caption.classList.remove('is-shown'), holdMs);
  }
  const fadeCaption = (ms = 2600) => { clearTimeout(captionTimer); captionTimer = setTimeout(() => caption.classList.remove('is-shown'), ms); };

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
    startBtn.disabled = true; setState('starting');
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
      S.outBuf = new Float32Array(S.outAnalyser.fftSize); S.freq = new Uint8Array(S.outAnalyser.frequencyBinCount);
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
    root.classList.add('is-live'); startBtn.hidden = true; controls.hidden = false;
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
    S.active = false; S.session++; S.request++; S.expecting = false; S.awaitingReview = false;
    // Stops a reply still on its way, and any small changes from it not yet applied (they open the review popup instead).
    try { AiAssistant.cancel(); } catch { /* nothing streaming */ }
    cancelSpeech();
    stopAudio();
    root.classList.remove('is-live'); startBtn.hidden = false; controls.hidden = true;
    showCaption('');
    setState('off');
    startBtn.focus();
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
    if (!S.active) return;
    if (e.detail.ok && e.detail.noUndo) say("It's done, but I couldn't save an undo for it, so saying undo won't reverse it.", 'listen');
    else if (!e.detail.ok) say(`Sorry, that change didn't go through. ${e.detail.reason || ''}`, 'listen');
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
    if (on) { S.recording = null; if (!S.speaking && S.state !== 'thinking') setState('muted'); }
    else if (!S.speaking && S.state !== 'thinking' && !S.awaitingReview) listen();
  }
  startBtn.addEventListener('click', (e) => { e.stopPropagation(); unlockSpeech(); init(); });
  function unlockSpeech() {
    try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* no speech */ }
  }
  strip.addEventListener('click', (e) => { if (!S.active && !e.target.closest('button')) init(); });
  micBtn.addEventListener('click', () => setMuted(!S.muted));
  stopBtn.addEventListener('click', () => { S.request++; cancelSpeech(); try { AiAssistant.cancel(); } catch { /* nothing streaming */ } S.expecting = false; S.replyDone = true; fadeCaption(600); afterSpeech(); });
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
      stopDocking(); stopLoop(); root.remove(); box.remove();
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
  // A mirrored equalizer: it follows the real sound of Orion's voice while it speaks and your voice while you talk,
  // sweeps gently while thinking, and breathes quietly while waiting.
  const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const BARS = 24;
  // Same colours as the strip's glow in style.css.
  const TONES = { listening: '201,152,20', speaking: '201,152,20', hearing: '201,152,20', thinking: '110,110,115', starting: '110,110,115', muted: '142,142,147', off: '142,142,147', error: '215,0,21', review: '201,52,0' };
  const bars = new Float32Array(BARS);
  let level = 0;

  // Average loudness (0..1) of each bar's slice of the voice range, from an analyser.
  function spectrum(analyser, out) {
    analyser.getByteFrequencyData(S.freq);
    const binHz = S.rate / analyser.fftSize, lo = 90, hi = 5000;
    for (let i = 0; i < BARS; i++) {
      // Bars are mirrored from the middle, so low notes sit in the centre.
      const k = Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2);
      const f0 = lo * Math.pow(hi / lo, k * 0.9), f1 = lo * Math.pow(hi / lo, Math.min(1, k * 0.9 + 0.12));
      let sum = 0, n = 0;
      for (let b = Math.max(1, Math.floor(f0 / binHz)); b <= Math.ceil(f1 / binHz) && b < S.freq.length; b++) { sum += S.freq[b]; n++; }
      out[i] = n ? Math.max(0, (sum / n - 70) / 150) : 0;
    }
  }

  const target = new Float32Array(BARS);
  function draw(now) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d'), t = reducedMotion() ? 0 : now / 1000, st = S.state;

    if (st === 'speaking' && S.playing && S.outAnalyser) spectrum(S.outAnalyser, target);
    else if ((st === 'hearing' || st === 'listening') && S.micAnalyser && !S.muted) {
      spectrum(S.micAnalyser, target);
      const gate = st === 'hearing' ? 1 : 0.45; // quieter while only listening for you
      for (let i = 0; i < BARS; i++) target[i] *= gate;
    } else {
      for (let i = 0; i < BARS; i++) {
        const x = i / (BARS - 1);
        if (st === 'speaking') target[i] = (0.25 + 0.5 * S.pulse) * (0.5 + 0.5 * Math.sin(i * 1.3 + t * 9)); // backup voice: no audio to read
        else if (st === 'thinking' || st === 'starting') target[i] = 0.08 + 0.42 * Math.exp(-Math.pow((x - (0.5 + 0.5 * Math.sin(t * 2.4))) * 5, 2));
        else target[i] = 0.04 + 0.03 * (0.5 + 0.5 * Math.sin(t * 1.6 - Math.abs(x - 0.5) * 6));
      }
    }
    S.pulse *= 0.92;
    let sum = 0;
    for (let i = 0; i < BARS; i++) {
      const v = Math.min(1, target[i]);
      bars[i] += (v - bars[i]) * (v > bars[i] ? 0.55 : 0.14); // quick to rise, slow to fall
      sum += bars[i];
    }
    level += (Math.min(1, sum / BARS * 2.2) - level) * 0.2;
    root.style.setProperty('--level', level.toFixed(3));

    g.clearRect(0, 0, w, h);
    const gap = w / BARS, bw = Math.max(dpr * 1.5, gap * 0.42), mid = h / 2, maxH = h * 0.92;
    const tone = TONES[st] || TONES.listening;
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, `rgba(${tone},0.35)`); grad.addColorStop(0.5, 'rgba(127,216,255,0.95)'); grad.addColorStop(1, `rgba(${tone},0.35)`);
    g.fillStyle = grad;
    g.shadowColor = `rgba(${tone},0.8)`; g.shadowBlur = 6 * dpr * level;
    for (let i = 0; i < BARS; i++) {
      const bh = Math.max(dpr * 2, bars[i] * maxH), x = i * gap + (gap - bw) / 2;
      g.beginPath();
      if (g.roundRect) g.roundRect(x, mid - bh / 2, bw, bh, bw / 2); else g.rect(x, mid - bh / 2, bw, bh);
      g.fill();
    }
  }
  function loop(now) { S.raf = requestAnimationFrame(loop); if (!document.hidden) draw(now); }
  function startLoop() { if (!S.raf && !reducedMotion()) S.raf = requestAnimationFrame(loop); else draw(performance.now()); }
  function stopLoop() { if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0; }
  startLoop();
  // Once the planner has loaded: load the natural voice only if the person chose it and its files are still cached.
  const waitForPlanner = setInterval(() => {
    if (typeof initialized !== 'undefined' && initialized && !ui.busy) { clearInterval(waitForPlanner); maybeLoadNatural(); }
  }, 500);

  // Read-only diagnostics, for troubleshooting from the browser console (Orion.debug).
  window.Orion = {
    get state() { return S.state; }, get active() { return S.active; }, start: init, end,
    get debug() {
      return { micDb: Math.round(S.micDb), floor: S.vad ? Math.round(S.vad.floor) : null, voiceModel: `${S.tts.state}${S.tts.device ? ' on ' + S.tts.device : ''}`,
        voice: S.tts.voice, backupVoice: S.browserVoice ? S.browserVoice.name : null, timings: S.timings.slice(), log: S.log.slice() };
    },
  };
})();
