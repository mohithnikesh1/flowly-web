// Orion voice: pure helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../voice-core.js');

test('loudness: silence is -100 dB, full-scale sine is about -3 dB', () => {
  assert.equal(V.levelDb(new Float32Array(1024)), -100);
  const sine = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 10));
  assert.ok(Math.abs(V.levelDb(sine) + 3) < 0.2);
});

// Feeds the detector a timeline of [durationMs, db] segments in 21 ms frames and collects its events with times.
function run(vad, segments) {
  const events = []; let t = 0;
  for (const [ms, db] of segments) for (let end = t + ms; t < end; t += 21) { const e = vad.push(db, t); if (e) events.push([e, t]); }
  return events;
}

test('speech detection: starts on speech above the noise, ends after a pause', () => {
  const events = run(V.createVad(), [[1000, -65], [1500, -30], [1200, -65]]);
  assert.deepEqual(events.map(e => e[0]), ['start', 'end']);
  assert.ok(events[0][1] >= 1000 && events[0][1] < 1200, 'starts within ~100 ms of speech');
  assert.ok(events[1][1] >= 2500 + 550 && events[1][1] < 2500 + 700, 'ends about 0.6 s after speech stops');
});

test('speech detection: short pauses between words do not end the clip', () => {
  const events = run(V.createVad(), [[800, -65], [600, -30], [400, -62], [600, -30], [1200, -65]]);
  assert.deepEqual(events.map(e => e[0]), ['start', 'end']);
});

test('speech detection: a click or cough is discarded, and steady background noise never triggers', () => {
  assert.deepEqual(run(V.createVad(), [[800, -65], [150, -25], [1200, -65]]).map(e => e[0]), ['start', 'discard']);
  assert.deepEqual(run(V.createVad(), [[6000, -40]]), [], 'a constant fan hum becomes the new floor');
});

test('speech detection: a short one-word command ("undo", about a third of a second) is kept, not discarded', () => {
  assert.deepEqual(run(V.createVad(), [[800, -65], [340, -25], [1200, -65]]).map(e => e[0]), ['start', 'end']);
});

test('speech detection: a clip that runs too long is cut at the limit', () => {
  const events = run(V.createVad({ maxSpeechMs: 2000 }), [[600, -65], [5000, -30]]);
  assert.equal(events[1][0], 'max');
});

test('interrupting: forceStart makes the main detector record until the user pauses', () => {
  const vad = V.createVad();
  vad.forceStart(5000);
  assert.equal(vad.speaking, true);
  let ended = null;
  for (let t = 5000; t < 7000; t += 21) { const e = vad.push(t < 6000 ? -30 : -70, t); if (e) { ended = [e, t]; break; } }
  assert.equal(ended[0], 'end');
  assert.ok(ended[1] >= 6000 + 550 && ended[1] < 6000 + 700);
});

test('interrupting: echo of Orion\'s own voice is ignored, the user speaking up is not', () => {
  assert.equal(V.bargeLevel(-45, -20), -100, 'echo well below what is playing');
  assert.equal(V.bargeLevel(-22, -20), -22, 'user talking near the mic');
  assert.equal(V.bargeLevel(-40, -80), -40, 'nothing playing: unchanged');
});

test('downsampling 48 kHz to 16 kHz keeps the length ratio and the signal', () => {
  const input = Float32Array.from({ length: 4800 }, () => 0.5);
  const out = V.downsample(input, 48000);
  assert.equal(out.length, 1600);
  assert.ok(out.every(v => Math.abs(v - 0.5) < 1e-6));
  assert.throws(() => V.downsample(input, 8000), /upsample/);
});

test('WAV encoding writes a valid 16 kHz mono 16-bit header and clips samples', () => {
  const wav = V.encodeWav(Float32Array.from([0, 1, -1, 2]));
  const view = new DataView(wav.buffer);
  const tag = o => String.fromCharCode(...wav.slice(o, o + 4));
  assert.deepEqual([tag(0), tag(8), tag(12), tag(36)], ['RIFF', 'WAVE', 'fmt ', 'data']);
  assert.deepEqual([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true), view.getUint32(40, true)], [1, 1, 16000, 16, 8]);
  assert.deepEqual([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)], [0, 32767, -32768, 32767]);
});

test('speakable text drops markdown, bullets, links and the proposals marker', () => {
  assert.equal(V.speakable('**Done!** Here:\n- Run\n- Read [docs](http://x.y)\u001e{"proposals":[]}'), 'Done! Here: Run. Read docs');
  assert.equal(V.speakable('You have 3 tasks (Nov 10):\n\n1. Study\n2. Gym'), 'You have 3 tasks (Nov 10): Study. Gym');
  assert.equal(V.speakable('See https://example.com now'), 'See a link now');
});

test('sentence queue speaks finished sentences while the reply is still streaming', () => {
  const q = V.createSentenceQueue();
  assert.deepEqual(q.feed('Sure. I moved'), ['Sure.']);
  assert.deepEqual(q.feed('Sure. I moved your run to Friday'), []);
  assert.deepEqual(q.feed('Sure. I moved your run to Friday. Anything else?'), ['I moved your run to Friday.']);
  assert.deepEqual(q.flush(), ['Anything else?']);
  assert.deepEqual(q.flush(), []);
  // A finished text needs both: the sentences feed() returns AND the last one from flush().
  const whole = V.createSentenceQueue();
  assert.deepEqual([...whole.feed('Good morning. Orion online. How can I help?'), ...whole.flush()], ['Good morning.', 'Orion online.', 'How can I help?']);
  // A formatted list reply never produces empty pieces like "." to be spoken.
  const list = V.createSentenceQueue();
  const said = [...list.feed('Here you go:\n\n- Study 2 at 12:12.\n- Gym.\n\nThat’s all.'), ...list.flush()];
  assert.ok(said.every(s => /[a-z0-9]/i.test(s)), JSON.stringify(said));
  const decimals = V.createSentenceQueue();
  assert.deepEqual(decimals.feed('It is 2.5 km. Good'), ['It is 2.5 km.']);
});

test('greeting uses the time of day, name and what is left today', () => {
  assert.equal(V.greeting({ name: 'Mohith', hour: 8, tasksLeft: 3, checkinsDue: 1 }), 'Good morning, Mohith. Orion online. You have 3 tasks left today and 1 check-in to log. How can I help?');
  assert.equal(V.greeting({ name: '', hour: 21, tasksLeft: 0, checkinsDue: 0 }), 'Good evening. Orion online. Your day is clear so far. How can I help?');
  assert.equal(V.partOfDay(14), 'afternoon');
});

test('voice choice uses only voices on this device (never online ones), preferring natural English voices', () => {
  const voices = [{ name: 'Microsoft David', lang: 'en-US', localService: true }, { name: 'Microsoft Aria Online (Natural)', lang: 'en-US', localService: false },
    { name: 'Microsoft Zira (Natural)', lang: 'en-US', localService: true }, { name: 'Hortense', lang: 'fr-FR', localService: true }];
  assert.equal(V.pickVoice(voices).name, 'Microsoft Zira (Natural)');
  assert.equal(V.pickVoice(voices, 'Microsoft David').name, 'Microsoft David');
  assert.equal(V.pickVoice(voices, 'Microsoft Aria Online (Natural)').name, 'Microsoft Zira (Natural)', 'an online voice is never used, even if saved');
  assert.equal(V.pickVoice([{ name: 'Google US English', lang: 'en-US', localService: false }]), null, 'only online voices: none (text instead)');
  assert.equal(V.pickVoice([{ name: 'Hortense', lang: 'fr-FR', localService: true }]).name, 'Hortense');
  assert.equal(V.pickVoice([]), null);
});

test('undo by voice: forgiving about punctuation, fillers and politeness', () => {
  for (const t of ['Undo.', 'Undo?', 'undo!', 'Undo that, please.', 'Can you undo that?', 'Orion, undo.', 'Undo that, Orion.',
    'Could you undo the last change?', 'Undo the move.', 'Oops, undo.', 'Take that back.', 'Put it back, please.', 'Okay, revert that.',
    'Cancel that.', 'Change it back.', 'Undo it again.', 'Hey Orion, can you undo that?', 'Undo, that’s wrong.', "No, I meant undo."]) {
    assert.equal(V.isUndoCommand(t), true, t);
  }
});

test('undo by voice: requests about something specific, or other requests, go to the assistant', () => {
  for (const t of ['Undo my gym task.', 'Undo the move of my workout to Friday.', 'Move it back two days.', 'Can you undo my check-in for yesterday?',
    'What tasks do I have today?', 'Cancel my study session.', 'Take that back to Monday.', 'Do it.', '', 'Reverse the order of my milestones please']) {
    assert.equal(V.isUndoCommand(t), false, t);
  }
});
