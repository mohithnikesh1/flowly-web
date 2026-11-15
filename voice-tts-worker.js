// Orion voice: runs the Kokoro speech model (Apache-2.0) in a background thread, so the page stays smooth.
// The model downloads once from Hugging Face and is then cached by the browser. No text or audio leaves the computer.
import { KokoroTTS } from 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let tts = null;

// cacheOnly: load only from files the browser already has. Any request to the model host fails, so a missing file or a model
// variant that was never downloaded makes the load fail (and the page offers the download again) instead of downloading it.
const MODEL_HOSTS = /(^|.)(huggingface.co|hf.co)$/i;
async function load(preferGpu, cacheOnly, warmVoice) {
  const realFetch = self.fetch;
  if (cacheOnly) {
    self.fetch = (input, init) => {
      let host = '';
      try { host = new URL(String(input?.url || input), self.location.href).hostname; } catch { /* not a URL */ }
      return MODEL_HOSTS.test(host) ? Promise.reject(new Error('not-cached')) : realFetch(input, init);
    };
  }
  try {
    const device = await loadAny(preferGpu);
    // One silent practice sentence: the first generation is slow (the graphics card prepares itself), so do it now. It also loads
    // the chosen voice's file, so it stays inside the cache-only window: a missing voice file must not download unasked.
    try { await tts.generate('Ready.', { voice: warmVoice || 'bm_george' }); }
    catch (e) { if (cacheOnly) throw e; /* otherwise the real sentences will retry */ }
    return device;
  } finally { self.fetch = realFetch; }
}
async function loadAny(preferGpu) {
  const attempts = [];
  if (preferGpu && self.navigator?.gpu) {
    try { if (await navigator.gpu.requestAdapter()) attempts.push(['webgpu', 'fp32']); } catch { /* no GPU access */ }
  }
  attempts.push(['wasm', 'q8']);
  let lastError = null;
  for (const [device, dtype] of attempts) {
    try {
      tts = await KokoroTTS.from_pretrained(MODEL, {
        dtype, device,
        progress_callback: (p) => { if (p && p.status === 'progress') postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); },
      });
      return device;
    } catch (e) { lastError = e; tts = null; }
  }
  throw lastError || new Error('The voice model could not load.');
}

// Requests are handled one at a time, in order (the model shouldn't run two generations at once).
// "cancel" takes effect at once: sentences from an interrupted reply that are still waiting are skipped.
let chain = Promise.resolve();
let dropBelow = 0;
self.onmessage = (event) => {
  const m = event.data || {};
  if (m.type === 'cancel') { dropBelow = Math.max(dropBelow, m.generation || 0); return; }
  chain = chain.then(() => handle(m));
};

async function handle(m) {
  if (m.type === 'speak' && (m.generation || 0) < dropBelow) { postMessage({ type: 'skipped', id: m.id }); return; }
  try {
    if (m.type === 'load') {
      const started = performance.now();
      const device = await load(m.preferGpu !== false, m.cacheOnly === true, m.voice);
      postMessage({ type: 'ready', device, ms: Math.round(performance.now() - started) });
    } else if (m.type === 'speak') {
      if (!tts) throw new Error('The voice model is not loaded.');
      const started = performance.now();
      const audio = await tts.generate(m.text, { voice: m.voice || 'bm_george', speed: m.speed || 1 });
      const samples = audio.audio instanceof Float32Array ? audio.audio : Float32Array.from(audio.audio);
      postMessage({ type: 'audio', id: m.id, samples, rate: audio.sampling_rate, ms: Math.round(performance.now() - started) }, [samples.buffer]);
    } else if (m.type === 'voices') {
      postMessage({ type: 'voices', voices: tts ? Object.keys(tts.voices || {}) : [] });
    }
  } catch (e) {
    const message = String((e && e.message) || e);
    // A cache-only load that needed a download: tell the page so it can offer the download instead of failing.
    if (m.type === 'load' && m.cacheOnly) { postMessage({ type: 'not-cached', message }); return; }
    postMessage({ type: 'error', id: m.id, message });
  }
}
