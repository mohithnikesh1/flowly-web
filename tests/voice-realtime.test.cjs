// Orion's live voice (voice-realtime.js): the protocol with a fake WebRTC connection. No network, no microphone.
const test = require('node:test');
const assert = require('node:assert/strict');

function setup({ startReply, toolOutput = 'Done: Move "Workout" to Friday.' } = {}) {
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
      if (action === 'context') return { instructions: 'fresh planner', labels: { 'day-1': 'o9' } };
      if (action === 'extend') return { seconds: 120 };
      return {};
    },
    onState: (s) => states.push(s),
    onCaption: (t, final) => captions.push([t, final]),
    onRemoteStream: () => {},
    onTool: async (c, labels) => { tools.push({ c, labels }); return toolOutput; },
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
