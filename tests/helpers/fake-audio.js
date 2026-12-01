'use strict';
// A stand-in AudioContext that records what a sound schedules: every node, its connections,
// start times and gain envelopes. `peak(since)` is the loudest envelope point of the nodes made
// after `since` (a node count), `starts(since)` their start times.
function fakeAudio() {
  const nodes = [];
  const param = () => ({
    value: 1, events: [],
    setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; },
    exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); },
    linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); },
    cancelScheduledValues(t) { this.events.push(['cancel', t]); },
    setTargetAtTime(v, t) { this.events.push(['target', v, t]); },
  });
  const node = kind => {
    const n = { kind, connections: [], type: '', curve: null, buffer: null,
      connect(x) { n.connections.push(x); return x; }, disconnect() { n.connections = []; },
      gain: param(), frequency: param(), detune: param(), Q: param(), delayTime: param(),
      start(t = 0) { n.started = t; }, stop(t) { n.stopped = t; } };
    nodes.push(n);
    return n;
  };
  const ctx = {
    currentTime: 10, sampleRate: 8000, state: 'running', destination: node('destination'),
    createGain: () => node('gain'), createOscillator: () => node('osc'), createBiquadFilter: () => node('filter'),
    createDelay: () => node('delay'), createWaveShaper: () => node('shaper'), createBufferSource: () => node('source'),
    createBuffer: (_c, len) => ({ getChannelData: () => new Float32Array(len) }),
    resume() {},
  };
  // loudness envelopes (voice.js env(): from 0.0001 up to a peak and back), not FM depths
  const envelope = n => n.kind === 'gain' && n.gain.events[0]?.[0] === 'set' && n.gain.events[0][1] === 0.0001;
  const peak = (since = 0) => Math.max(0, ...nodes.slice(since).filter(envelope)
    .flatMap(n => n.gain.events.filter(e => e[0] === 'exp').map(e => e[1])));
  const starts = (since = 0) => nodes.slice(since).filter(n => n.started !== undefined && n.kind !== 'destination').map(n => n.started);
  return { ctx, nodes, peak, starts };
}

// A Voice wired to a fake context, ready to play. Resolves to { voice, audio }.
async function fakeVoice(loadRenderer, o = {}) {
  globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });   // util.js reads it on import
  const { Voice } = await loadRenderer('voice.js');
  const audio = fakeAudio();
  const voice = new Voice();
  voice.ensure(() => audio.ctx);
  if (o.muted) voice.configure({ muted: true });
  return { voice, audio };
}

module.exports = { fakeAudio, fakeVoice };
