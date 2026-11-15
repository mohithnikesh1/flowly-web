/* Orion voice (Phase 3): pure helpers with no DOM, audio or network access, so they are tested in Node.
   Speech detection, audio conversion to WAV, sentence splitting for speech, text cleanup, greeting, voice choice. */
(function (root) {
  'use strict';
  const TARGET_RATE = 16000;

  // Loudness of one block of samples, in decibels (0 dB = full scale). Silence is about -100.
  function levelDb(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / Math.max(1, samples.length));
    return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
  }

  // Speech detector driven by loudness, with a background-noise estimate that adapts slowly.
  // push(db, ms) returns 'start' when speech begins, 'end' after a pause, 'max' if a clip runs too long, or null.
  // The end of speech is judged against the speaker's own voice, not only the room: sound well below how loud they were
  // speaking counts as silence, and steady, flat sound (a fan, hum or traffic; speech always rises and falls) counts as
  // background noise. Otherwise a noisy room, or a microphone turning its gain up in a pause, can keep a turn open.
  function createVad(options = {}) {
    const o = { startMargin: 14, endMargin: 8, minLevel: -55, startFrames: 4, silenceMs: 600, minSpeechMs: 300, maxSpeechMs: 20000, warmupMs: 500,
      dropDb: 14, steadyMs: 900, steadyStdDb: 2, ...options };
    let floor = o.initialFloor ?? -60, loud = 0, loudSince = 0, speaking = false, startedAt = 0, lastLoudAt = 0, firstAt = null;
    let voice = null, recent = [];
    function steadyNoise(ms) {
      // The last steadyMs of sound is flat and clearly quieter than the voice: background, not speech.
      while (recent.length && ms - recent[0].ms > o.steadyMs) recent.shift();
      if (recent.length < 4 || ms - recent[0].ms < o.steadyMs * 0.8) return null;
      const mean = recent.reduce((s, r) => s + r.db, 0) / recent.length;
      const sd = Math.sqrt(recent.reduce((s, r) => s + (r.db - mean) ** 2, 0) / recent.length);
      return sd < o.steadyStdDb && voice !== null && mean < voice - 6 ? mean : null;
    }
    // Between turns: a steady sound that lasts (a fan switched on, the mic's gain settling) becomes the new background.
    function steadyLevel(ms) {
      while (recent.length && ms - recent[0].ms > o.steadyMs) recent.shift();
      if (recent.length < 4 || ms - recent[0].ms < o.steadyMs * 0.8) return null;
      const mean = recent.reduce((s, r) => s + r.db, 0) / recent.length;
      const sd = Math.sqrt(recent.reduce((s, r) => s + (r.db - mean) ** 2, 0) / recent.length);
      return sd < o.steadyStdDb ? mean : null;
    }
    // When a turn ends, the level of the pause that ended it is the room's background now.
    function learnPause(ms) {
      const tail = recent.filter(r => ms - r.ms <= o.silenceMs);
      if (tail.length) floor = Math.min(-30, Math.max(floor, tail.reduce((s, r) => s + r.db, 0) / tail.length));
      recent = [];
    }
    return {
      get floor() { return floor; },
      get speaking() { return speaking; },
      reset() { loud = 0; speaking = false; voice = null; recent = []; },
      // Used when another detector already heard the user start (interrupting Orion): carry on as if speech started at ms.
      forceStart(ms) { speaking = true; startedAt = ms; lastLoudAt = ms; loud = 0; voice = null; recent = []; if (firstAt === null) firstAt = ms - o.warmupMs; },
      push(db, ms) {
        if (firstAt === null) firstAt = ms;
        // Calibration: for the first moments after the mic opens, just learn the room's background level.
        if (ms - firstAt < o.warmupMs) { floor = Math.min(-30, Math.max(-90, floor + (db - floor) * 0.3)); return null; }
        if (!speaking) {
          // Track the noise floor: follow quiet levels quickly, louder levels very slowly, and a steady hum fully.
          floor = db < floor ? floor + (db - floor) * 0.3 : floor + (db - floor) * 0.01;
          recent.push({ ms, db });
          const hum = steadyLevel(ms);
          if (hum !== null && hum > floor) floor = hum;
          floor = Math.min(-30, Math.max(-90, floor));
          if (db > floor + o.startMargin && db > o.minLevel) { if (loud++ === 0) loudSince = ms; } else loud = 0;
          // Speech is timed from its first loud moment, so a short word ("undo") isn't cut short by the start check.
          if (loud >= o.startFrames) { speaking = true; startedAt = loudSince; lastLoudAt = ms; loud = 0; voice = db; recent = recent.filter(r => r.ms >= loudSince); return 'start'; }
          return null;
        }
        // How loud this person is speaking: follows their louder moments, ignores the quiet ones.
        if (voice === null || db > voice - 6) voice = voice === null ? db : voice + (db - voice) * 0.1;
        recent.push({ ms, db });
        const noise = steadyNoise(ms);
        if (noise !== null && noise > floor) floor = Math.min(-30, noise); // the room got louder: remember it for next time
        const line = Math.max(floor + o.endMargin, voice - o.dropDb);
        if (db > line && noise === null) lastLoudAt = ms;
        if (ms - startedAt >= o.maxSpeechMs) { speaking = false; recent = []; return 'max'; } // still talking: nothing to learn
        if (ms - lastLoudAt >= o.silenceMs) {
          speaking = false; learnPause(ms);
          return lastLoudAt - startedAt >= o.minSpeechMs ? 'end' : 'discard';
        }
        return null;
      },
    };
  }

  // Averages groups of samples down to 16 kHz (enough for speech, and a third of the upload size).
  function downsample(samples, fromRate, toRate = TARGET_RATE) {
    if (fromRate === toRate) return Float32Array.from(samples);
    if (fromRate < toRate) throw new Error('Cannot upsample.');
    const ratio = fromRate / toRate, out = new Float32Array(Math.floor(samples.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const from = Math.floor(i * ratio), to = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = from; j < to; j++) sum += samples[j];
      out[i] = to > from ? sum / (to - from) : 0;
    }
    return out;
  }

  // 16-bit mono PCM WAV, the format the ai-transcribe function accepts.
  function encodeWav(samples, rate = TARGET_RATE) {
    const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
    const text = (offset, s) => { for (let i = 0; i < s.length; i++) bytes[offset + i] = s.charCodeAt(i); };
    text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return bytes;
  }

  // Makes assistant text pleasant to hear: no markdown symbols, bullets, links or the proposals marker.
  function speakable(text) {
    return String(text || '')
      .split('\u001e')[0]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'a link')
      .replace(/[*_`#>]+/g, '')
      .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, '')
      .replace(/([.!?:;,])\s*\n+\s*/g, '$1 ')
      .replace(/\s*\n+\s*/g, '. ')
      .replace(/:\s*\./g, ':')
      .replace(/\.\s*\./g, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  // Splits a reply that is still streaming into finished sentences, so speech can start before the reply ends.
  // feed(fullTextSoFar) returns new complete sentences; flush() returns whatever is left at the end.
  function createSentenceQueue() {
    let used = 0, latest = '';
    const take = (final) => {
      const rest = latest.slice(used), out = [];
      // A sentence ends at . ! or ? followed by a space or the end (so "2.5" isn't split), or at a line break.
      const re = /[\s\S]*?(?:[.!?]+["'”’)]*(?=\s|$)|\n)/g;
      let m, consumed = 0;
      while ((m = re.exec(rest))) {
        if (!final && m.index + m[0].length >= rest.length) break; // the stream may continue this sentence
        const s = speakable(m[0]); if (/[a-z0-9]/i.test(s)) out.push(s); // skip pieces with nothing to say, like "."
        consumed = m.index + m[0].length;
      }
      if (final) { const tail = speakable(rest.slice(consumed)); if (/[a-z0-9]/i.test(tail)) out.push(tail); consumed = rest.length; }
      used += consumed;
      return out;
    };
    return {
      feed(full) { latest = String(full || ''); return take(false); },
      flush() { return take(true); },
    };
  }

  function partOfDay(hour) { return hour < 5 ? 'evening' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'; }

  // Spoken greeting built from the planner data, so it costs no AI message.
  function greeting({ name, hour, tasksLeft, checkinsDue }) {
    const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
    const parts = [];
    if (tasksLeft) parts.push(`${n(tasksLeft, 'task')} left today`);
    if (checkinsDue) parts.push(`${n(checkinsDue, 'check-in')} to log`);
    const who = name ? `, ${name}` : '';
    const plan = parts.length ? `You have ${parts.join(' and ')}.` : 'Your day is clear so far.';
    return `Good ${partOfDay(hour)}${who}. Orion online. ${plan} How can I help?`;
  }

  // Picks the most natural-sounding English voice the browser offers.
  // Only voices that run on this device (localService): an online voice would send the reply text, which can contain the
  // user's planner details, to a third-party speech service. With no local voice, Orion shows its replies as text instead.
  function pickVoice(voices, preferredName) {
    const list = (voices || []).filter(v => v && v.lang && v.localService === true);
    if (preferredName) { const chosen = list.find(v => v.name === preferredName); if (chosen) return chosen; }
    const english = list.filter(v => /^en(-|_|$)/i.test(v.lang));
    const score = v => (/natural|neural|online/i.test(v.name) ? 8 : 0) + (/google/i.test(v.name) ? 4 : 0) + (/aria|jenny|guy|ava|andrew|emma|brian/i.test(v.name) ? 3 : 0) +
      (/en-us/i.test(v.lang.replace('_', '-')) ? 2 : 0) + (v.localService ? 1 : 0);
    return english.sort((a, b) => score(b) - score(a))[0] || list[0] || null;
  }

  // While Orion is talking, the microphone also picks up Orion's own voice from the speakers.
  // Count it as the user only if it's loud relative to what Orion is playing (an echo is much quieter than the source).
  function bargeLevel(micDb, outputDb, gap = 12) {
    return outputDb > -50 && micDb < outputDb - gap ? -100 : micDb;
  }

  // Is this short phrase a request to undo the last change ("Undo?", "Can you undo that, Orion?", "Take that back")?
  // It needs an undo phrase, and every other word must be filler. Anything naming a specific item ("undo my gym task")
  // or anything longer goes to the assistant instead.
  const UNDO_PHRASES = [/\bundo\b/, /\breverse\b/, /\brevert\b/, /\btake (?:that|it|this) back\b/, /\bput (?:that|it|this) back\b/,
    /\bchange (?:that|it|this) back\b/, /\bcancel (?:that|this|it|the last (?:change|one|thing|move))\b/];
  const UNDO_FILLER = new Set(['undo', 'reverse', 'revert', 'take', 'put', 'change', 'cancel', 'back', 'that', 'it', 'this', 'the', 'last',
    'one', 'thing', 'move', 'please', 'orion', 'hey', 'ok', 'okay', 'no', 'oh', 'actually', 'wait', 'oops', 'sorry', 'just', 'can', 'could',
    'would', 'will', 'you', 'go', 'ahead', 'and', 'now', 'again', 'i', 'want', 'to', 'meant', 'mean', "that's", 'wrong', 'never', 'mind']);
  function isUndoCommand(text) {
    const clean = String(text || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    const words = clean.split(' ');
    if (words.length > 10 || !UNDO_PHRASES.some((re) => re.test(clean))) return false;
    return words.every((w) => UNDO_FILLER.has(w));
  }

  const api = { TARGET_RATE, levelDb, createVad, isUndoCommand, bargeLevel, downsample, encodeWav, speakable, createSentenceQueue, greeting, partOfDay, pickVoice };
  root.VoiceCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
