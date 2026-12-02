/* Orion's live voice: a speech-to-speech conversation with OpenAI's Realtime model over WebRTC.
   The page never holds an OpenAI key: the WebRTC offer goes to the realtime-voice Edge Function, which starts the call
   with Orion's rules, the planner and the tools, and returns OpenAI's answer. Audio flows directly between the browser and
   OpenAI; events (speech started, transcripts, tool calls) arrive on the "oai-events" data channel.
   This file only speaks the protocol. voice.js owns the orb, the buttons and the captions, and applies changes.
   OrionLive.create(hooks) -> { start(micStream, greeting), end(), mute(on), stop(), done(), callId }
   hooks: request(action, body) -> Promise<json>, onState(state), onCaption(text, final), onRemoteStream(stream),
          onTool({ name, arguments, call_id }, labels) -> Promise<string>, onRefresh() (planner changed: send new context),
          onEnded(message), log(text) */
(function (root) {
  'use strict';
  const EXTEND_BEFORE_MS = 25000; // ask for more time this long before the reserved block runs out

  function create(hooks) {
    let pc = null, dc = null, callId = null, labels = {}, ended = false, extendTimer = 0, mic = null;
    const transcripts = new Map(); // response_id -> words so far
    let speaking = false, pendingTools = 0;
    const log = (t) => { try { hooks.log && hooks.log(t); } catch { /* ignore */ } };
    const send = (event) => { if (dc && dc.readyState === 'open') dc.send(JSON.stringify(event)); };

    function scheduleExtend(seconds) {
      clearTimeout(extendTimer);
      extendTimer = setTimeout(async () => {
        if (ended) return;
        let r = null;
        try { r = await hooks.request('extend', { call_id: callId }); } catch { r = null; }
        if (ended) return;
        if (r && r.seconds) { scheduleExtend(r.seconds); return; }
        // Out of time (the server has already hung up), or the check failed: end politely.
        finish((r && r.error) || "Orion's voice session ended. Start it again to keep talking.");
      }, Math.max(5000, seconds * 1000 - EXTEND_BEFORE_MS));
    }

    async function runTools(calls) {
      pendingTools += calls.length;
      hooks.onState('thinking');
      let changed = false;
      for (const call of calls) {
        let output = '';
        try { output = await hooks.onTool(call, labels); } catch (e) { output = `Not done: ${e && e.message ? e.message : 'something went wrong'}.`; }
        if (ended) return;
        if (/^(Done|Undone)/.test(output)) changed = true;
        send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: call.call_id, output } });
      }
      pendingTools -= calls.length;
      // The planner changed: give Orion the fresh view (new labels) before it answers.
      if (changed) {
        try {
          const ctx = await hooks.request('context', { find: true, press: true, full: true });
          if (ctx && ctx.instructions) { labels = ctx.labels || labels; send({ type: 'session.update', session: { type: 'realtime', instructions: ctx.instructions } }); }
        } catch { /* keep the old view; the tool check still uses fresh data */ }
        try { hooks.onRefresh && hooks.onRefresh(); } catch { /* ignore */ }
      }
      if (!ended) send({ type: 'response.create' });
    }

    function onEvent(ev) {
      switch (ev.type) {
        case 'input_audio_buffer.speech_started': hooks.onState('hearing'); break;
        case 'input_audio_buffer.speech_stopped': hooks.onState('thinking'); break;
        case 'response.created': if (!speaking) hooks.onState('thinking'); break;
        case 'output_audio_buffer.started': speaking = true; hooks.onState('speaking'); break;
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          speaking = false; if (!pendingTools) hooks.onState('listening'); break;
        case 'response.output_audio_transcript.delta': {
          const id = ev.response_id || 'r';
          const text = (transcripts.get(id) || '') + (ev.delta || '');
          transcripts.set(id, text); hooks.onCaption(text, false); break;
        }
        case 'response.output_audio_transcript.done':
          transcripts.delete(ev.response_id || 'r'); hooks.onCaption(ev.transcript || '', true); break;
        case 'response.done': {
          const out = (ev.response && ev.response.output) || [];
          const calls = out.filter((i) => i && i.type === 'function_call').map((i) => ({ name: i.name, arguments: i.arguments || '{}', call_id: i.call_id }));
          if (calls.length) runTools(calls);
          else if (!speaking && !pendingTools) hooks.onState('listening');
          if (ev.response && ev.response.status === 'failed') log(`response failed: ${JSON.stringify(ev.response.status_details || {}).slice(0, 200)}`);
          break;
        }
        case 'error': log(`server error: ${(ev.error && (ev.error.code || ev.error.message)) || 'unknown'}`); break;
        default: break;
      }
    }

    async function start(micStream, greeting) {
      mic = micStream;
      pc = new RTCPeerConnection();
      pc.ontrack = (e) => hooks.onRemoteStream(e.streams[0]);
      mic.getAudioTracks().forEach((t) => pc.addTrack(t, mic));
      dc = pc.createDataChannel('oai-events');
      dc.onmessage = (e) => { let ev = null; try { ev = JSON.parse(e.data); } catch { return; } onEvent(ev); };
      dc.onopen = () => {
        log('live voice connected');
        hooks.onState('thinking');
        // Orion speaks first: a short greeting in its own words.
        send({ type: 'response.create', response: { instructions: `Greet the user in one short, warm sentence based on this: "${greeting}". Then stop and listen.` } });
      };
      pc.onconnectionstatechange = () => {
        if (!ended && ['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
          if (pc.connectionState === 'disconnected') return; // often recovers by itself
          finish("Orion's voice connection dropped. Start it again to keep talking.");
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      // find: this page can show where a task is (the find_task tool is only offered to pages that say so).
      const r = await hooks.request('start', { sdp: offer.sdp, find: true, press: true, full: true });
      if (!r || !r.sdp) { cleanup(); const err = new Error((r && r.error) || "Orion's live voice isn't available right now."); err.fallback = !r || r.fallback === true; err.limit = r && r.limit; throw err; }
      callId = r.call_id; labels = r.labels || {};
      await pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
      scheduleExtend(r.seconds || 120);
      log(`live call started (${r.remaining ?? '?'} s left today after this block)`);
    }

    function cleanup() {
      clearTimeout(extendTimer);
      try { dc && dc.close(); } catch { /* closed */ }
      try { pc && pc.close(); } catch { /* closed */ }
      dc = null; pc = null;
    }
    // Ends the call: hangs up on OpenAI's side (through the function) and gives unused time back.
    function finish(message) {
      if (ended) return;
      ended = true;
      const id = callId;
      cleanup();
      if (id) hooks.request('end', { call_id: id }).catch(() => {});
      hooks.onEnded(message || '');
    }

    return {
      start,
      end: () => finish(''),
      // Mute: the microphone track stops sending (nothing is heard or billed as speech).
      mute(on) { if (mic) mic.getAudioTracks().forEach((t) => { t.enabled = !on; }); },
      // Stop talking: cancel the reply and drop the audio not yet played.
      stop() { send({ type: 'response.cancel' }); send({ type: 'output_audio_buffer.clear' }); },
      // Done talking: take what was said so far as the turn and answer now.
      done() { send({ type: 'input_audio_buffer.commit' }); send({ type: 'response.create' }); hooks.onState('thinking'); },
      // Typed words in a live call (diagnostics, and the same as saying them).
      sendText(text) { send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: String(text).slice(0, 2000) }] } }); send({ type: 'response.create' }); },
      get callId() { return callId; },
      get active() { return !ended && Boolean(pc); },
    };
  }

  root.OrionLive = { create };
})(typeof window !== 'undefined' ? window : globalThis);
