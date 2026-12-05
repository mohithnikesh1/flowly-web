// Orion's live voice (voice-realtime.js): the protocol with a fake WebRTC connection. No network, no microphone.
const test = require('node:test');
const assert = require('node:assert/strict');

function setup({ startReply, toolOutput = 'Done: Move "Workout" to Friday.', onContext, toolAnswer } = {}) {
  const sent = [], requests = [], states = [], captions = [], ended = [], tools = [];
  let channel = null;
  globalThis.RTCPeerConnection = class {
    constructor() { this.connectionState = 'new'; }
    addTrack() {}
    createDataChannel(label) { channel = { label, readyState: 'open', send: (t) => sent.push(JSON.parse(t)), close() {} }; return channel; }
    async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; }
    async setLocalDescription() {}
    async setRemoteDescription(d) { this.remote = d; }
    close() { this.closed = true; }
  };
  delete require.cache[require.resolve('../voice-realtime.js')];
  require('../voice-realtime.js');
  const call = globalThis.OrionLive.create({
    request: async (action, body) => {
      requests.push({ action, body });
      if (action === 'start') return startReply || { sdp: 'v=0 answer', call_id: 'rtc_1', seconds: 120, remaining: 400, labels: { 'day-1': 'o1' } };
      if (action === 'context') { if (onContext) await onContext(); return { instructions: 'fresh planner', labels: { 'day-1': 'o9' } }; }
      if (action === 'extend') return { seconds: 120 };
      return {};
    },
    onState: (s) => states.push(s),
    onCaption: (t, final) => captions.push([t, final]),
    onRemoteStream: () => {},
    onTool: async (c, labels) => { tools.push({ c, labels }); return toolAnswer || toolOutput; },
    onEnded: (m) => ended.push(m),
  });
  const mic = { getAudioTracks: () => [{ enabled: true }] };
  const emit = (ev) => channel.onmessage({ data: JSON.stringify(ev) });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { call, mic, sent, requests, states, captions, ended, tools, emit, tick, get channel() { return channel; } };
}

test('live voice: start sends the offer to the server, uses its answer, and greets first', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Good evening, Sam.');
  assert.equal(t.channel.label, 'oai-events');
  assert.deepEqual(t.requests[0], { action: 'start', body: { sdp: 'v=0 offer', find: true, press: true, full: true } });
  assert.equal(t.call.callId, 'rtc_1');
  t.channel.onopen();
  assert.equal(t.sent[0].type, 'response.create'); assert.match(t.sent[0].response.instructions, /Good evening, Sam/);
  t.call.end();
});

test('live voice: events drive the orb states and Orion\'s caption', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_started' });
  t.emit({ type: 'input_audio_buffer.speech_stopped' });
  t.emit({ type: 'output_audio_buffer.started' });
  t.emit({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'Sure, ' });
  t.emit({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'done.' });
  t.emit({ type: 'response.output_audio_transcript.done', response_id: 'r1', transcript: 'Sure, done.' });
  t.emit({ type: 'output_audio_buffer.stopped' });
  assert.deepEqual(t.states, ['hearing', 'thinking', 'speaking', 'listening']);
  assert.deepEqual(t.captions, [['Sure, ', false], ['Sure, done.', false], ['Sure, done.', true]]);
  t.call.end();
});

test('live voice: a tool call is handled, its result goes back, the planner view is refreshed, then Orion answers', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'move_task_occurrence', call_id: 'call_1', arguments: '{"occurrence_id":"day-1"}' }] } });
  for (let i = 0; i < 5; i++) await t.tick();
  assert.equal(t.tools.length, 1); assert.equal(t.tools[0].c.name, 'move_task_occurrence'); assert.deepEqual(t.tools[0].labels, { 'day-1': 'o1' });
  const types = t.sent.map((e) => e.type);
  assert.deepEqual(types, ['conversation.item.create', 'session.update', 'response.create']);
  assert.deepEqual(t.sent[0].item, { type: 'function_call_output', call_id: 'call_1', output: 'Done: Move "Workout" to Friday.' });
  assert.equal(t.sent[1].session.instructions, 'fresh planner');
  // The next tool call uses the refreshed labels.
  t.emit({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'move_task_occurrence', call_id: 'call_2', arguments: '{}' }] } });
  for (let i = 0; i < 5; i++) await t.tick();
  assert.deepEqual(t.tools[1].labels, { 'day-1': 'o9' });
  t.call.end();
});

test('live voice: a refused change is reported without refreshing the planner view', async () => {
  const t = setup({ toolOutput: 'Not done: that day is not in the planner.' });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'move_task_occurrence', call_id: 'c', arguments: '{}' }] } });
  for (let i = 0; i < 5; i++) await t.tick();
  assert.deepEqual(t.sent.map((e) => e.type), ['conversation.item.create', 'response.create']);
  assert.ok(!t.requests.some((r) => r.action === 'context'));
  t.call.end();
});

test('live voice: Stop, Done, Mute and End send the right things', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.call.stop();
  t.call.done();
  assert.deepEqual(t.sent.map((e) => e.type), ['response.cancel', 'output_audio_buffer.clear', 'input_audio_buffer.commit', 'response.create']);
  const track = { enabled: true }; const t2 = setup(); await t2.call.start({ getAudioTracks: () => [track] }, 'Hi');
  t2.call.mute(true); assert.equal(track.enabled, false); t2.call.mute(false); assert.equal(track.enabled, true);
  t.call.end();
  assert.deepEqual(t.requests.at(-1), { action: 'end', body: { call_id: 'rtc_1' } });
  assert.deepEqual(t.ended, ['']);
  t.call.end(); // a second End does nothing
  assert.equal(t.requests.filter((r) => r.action === 'end').length, 1);
  t2.call.end();
});

test('live voice: when the server says no (no time left, not confirmed), start fails with its message and no fallback', async () => {
  const t = setup({ startReply: { error: "You've used today's 10 minutes of voice.", limit: 'day' } });
  await assert.rejects(t.call.start(t.mic, 'Hi'), (e) => /10 minutes/.test(e.message) && e.fallback === false && e.limit === 'day');
  const t2 = setup({ startReply: { error: 'unavailable', fallback: true } });
  await assert.rejects(t2.call.start(t2.mic, 'Hi'), (e) => e.fallback === true);
});

const TRANSCRIBING = { sdp: 'v=0 answer', call_id: 'rtc_1', seconds: 120, remaining: 400, labels: {}, transcribe: true };
const fnCall = (id, name = 'edit_item') => ({ type: 'function_call', name, call_id: id, arguments: '{}' });
const settle = async (t) => { for (let i = 0; i < 5; i++) await t.tick(); };

test('live voice: what the user said goes with the tool call, waiting briefly for it when it is late', async () => {
  const t = setup({ startReply: TRANSCRIBING });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.created', response: { id: 'r1' } });
  t.emit({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 0, 'waits for the words');
  t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Rename it to Jog' });
  await settle(t);
  assert.equal(t.tools[0].c.heard, 'Rename it to Jog');
  t.call.end();
});
test('live voice: a tool call never waits long for missing words', async () => {
  const t = setup({ startReply: TRANSCRIBING });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'conversation.item.input_audio_transcription.failed', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 1); assert.equal(t.tools[0].c.heard, '');
  t.call.end();
});
test('live voice: with transcription off, a tool call does not wait at all', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 1); assert.equal(t.tools[0].c.heard, '');
  t.call.end();
});
test("live voice: a tool call gets its own turn's words, never a later turn's", async () => {
  const t = setup({ startReply: TRANSCRIBING });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.created', response: { id: 'r1' } });
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
  t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u2', transcript: 'Make it repeat daily' });
  t.emit({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 0, "turn two's words don't count for turn one");
  t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Rename it to Jog' });
  await settle(t);
  assert.equal(t.tools[0].c.heard, 'Rename it to Jog');
  t.call.end();
});
test('live voice: Stop while a tool call waits for the words means nothing is done', async () => {
  const t = setup({ startReply: TRANSCRIBING });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  t.call.stop();
  t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Rename it' });
  await settle(t);
  assert.equal(t.tools.length, 0);
  const out = t.sent.find((e) => e.item && e.item.type === 'function_call_output');
  assert.match(out.item.output, /^Not done/);
  assert.ok(!t.sent.some((e) => e.type === 'response.create'));
  t.call.end();
});
test('live voice: a cancelled reply changes nothing', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.done', response: { status: 'cancelled', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 0);
  assert.match(t.sent[0].item.output, /^Not done/);
  t.call.end();
});
test('live voice: one spoken request makes at most three changes, across replies', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a'), fnCall('b'), fnCall('f', 'find_task')] } });
  await settle(t);
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c'), fnCall('d')] } });
  await settle(t);
  assert.deepEqual(t.tools.map((x) => x.c.call_id), ['a', 'b', 'f', 'c']);
  const d = t.sent.find((e) => e.item && e.item.call_id === 'd');
  assert.match(d.item.output, /up to 3 changes/);
  // The next spoken request starts a new count.
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('e')] } });
  await settle(t);
  assert.equal(t.tools.at(-1).c.call_id, 'e');
  t.call.end();
});

test('live voice: Stop between a reply starting and finishing cancels its tool calls', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.created', response: { id: 'r1' } });
  t.call.stop();
  t.emit({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  assert.equal(t.tools.length, 0);
  t.call.end();
});
test('live voice: Stop while the change is being checked stops it being saved', async () => {
  const t = setup();
  let wasCurrent = null;
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c1')] } });
  await settle(t);
  t.call.stop();
  wasCurrent = t.tools[0].c.current();
  assert.equal(wasCurrent, false);
  t.call.end();
});
test("live voice: Orion's answer after a tool keeps that turn's words and count, even if the user spoke again", async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a'), fnCall('b'), fnCall('c')] } });
  await settle(t);
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
  const asked = t.sent.filter((e) => e.type === 'response.create').at(-1);
  assert.deepEqual(asked.response.metadata, { turn: 'u1', gen: '0' });
  t.emit({ type: 'response.created', response: { id: 'cont', metadata: asked.response.metadata } }); // the continuation
  t.emit({ type: 'response.done', response: { id: 'cont', status: 'completed', output: [fnCall('d')] } });
  await settle(t);
  assert.match(t.sent.find((e) => e.item && e.item.call_id === 'd').item.output, /up to 3 changes/);
  t.call.end();
});
test('live voice: a refused change does not use up the allowance', async () => {
  const t = setup({ toolOutput: 'Not done: that task is not in the planner.' });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a'), fnCall('b'), fnCall('c'), fnCall('d')] } });
  await settle(t);
  assert.equal(t.tools.length, 4);
  t.call.end();
});

test('live voice: Stop while the planner view refreshes means no continuation', async () => {
  let release;
  const t = setup({ onContext: () => new Promise((r) => { release = r; }) });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a')] } });
  await settle(t);
  assert.equal(t.tools.length, 1);
  t.call.stop();
  release();
  await settle(t);
  assert.ok(!t.sent.some((e) => e.type === 'response.create'), 'no continuation after Stop');
  t.call.end();
});
test('live voice: a call that may make only some changes is told how many', async () => {
  const t = setup();
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a'), fnCall('b')] } });
  await settle(t);
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('c')] } });
  await settle(t);
  assert.equal(t.tools.at(-1).c.allowance, 1);
  t.call.end();
});
test('live voice: one output with two changes counts as two', async () => {
  const t = setup({ toolAnswer: { output: 'Done: Rename the goal to "Mark as Done: invoices". Waiting on screen for the user to confirm: Archive the goal.', changes: 2 } });
  await t.call.start(t.mic, 'Hi');
  t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
  t.emit({ type: 'response.done', response: { status: 'completed', output: [fnCall('a'), fnCall('b'), fnCall('c')] } });
  await settle(t);
  assert.deepEqual(t.tools.map((x) => x.c.allowance), [3, 1], 'after two changes only one more may be made');
  assert.match(t.sent.find((e) => e.item && e.item.call_id === 'c').item.output, /up to 3 changes/);
  t.call.end();
});
