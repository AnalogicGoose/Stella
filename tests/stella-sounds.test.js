// Stella's sound palette: every motion sound is a real cue, and none of the old pre-Stella sounds are left.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/renderer/js/voice.js'), 'utf8');
const cues = JSON.parse(source.match(/export const CUES = (\[[^\]]*\])/)[1].replace(/'/g, '"'));

test('every motion sound names a cue the voice can play', async () => {
  const { MOTION_CUES, MOTIONS } = await import('../src/renderer/js/stella/motions.js');
  for (const [motion, cue] of Object.entries(MOTION_CUES)) {
    assert.ok(MOTIONS[motion], `${motion} is a motion`);
    assert.ok(cues.includes(cue), `${cue} is a cue`);
  }
});

test('the old pre-Stella sounds and harsh waveforms are gone', () => {
  for (const old of ['bolt', 'charge', 'possess', 'star', 'land', 'rise']) assert.ok(!cues.includes(old), old);
  assert.doesNotMatch(source, /'sawtooth'|'square'/);
});

test('every cue has a synth', () => {
  for (const cue of cues) assert.ok(source.includes(`${/-/.test(cue) ? `'${cue}'` : cue}: () => this.`), cue);
});

test('away mode has its own sounds, documented', () => {
  for (const cue of ['curl-up', 'unfurl']) {
    assert.ok(cues.includes(cue), `${cue} is a cue`);
    assert.match(fs.readFileSync(path.join(__dirname, '../docs/SOUNDS.md'), 'utf8'), new RegExp('`' + cue + '`'));
  }
});

// ---- her wake-up sound ----
const { loadRenderer } = require('./helpers/esm.js');
const { fakeVoice } = require('./helpers/fake-audio.js');

test('the wake-up sound follows the intro, from its start to a little after its end', async () => {
  assert.ok(cues.includes('wake-up'));
  const { voice, audio } = await fakeVoice(loadRenderer);
  const since = audio.nodes.length, t0 = audio.ctx.currentTime;
  voice.play('wake-up', { duration: 1800 });
  const starts = audio.starts(since);
  assert.ok(starts.length > 20, `${starts.length} hits`);
  assert.ok(Math.min(...starts) >= t0, 'nothing before it starts');
  assert.ok(Math.max(...starts) <= t0 + 1.8 + 1.2, `last hit at +${Math.max(...starts) - t0}`);
  const p = audio.peak(since);
  assert.ok(p >= 0.05 && p <= 0.09, `peak ${p}`);
});

test('the wake-up sound can be cut short: it fades out within 0.15 s', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer);
  voice.play('wake-up', { duration: 1800 });
  const bus = voice.wakeBus;
  assert.ok(bus, 'it plays through its own bus');
  voice.stopWake();
  const ramp = bus.gain.events.filter(e => e[0] === 'lin' || e[0] === 'exp' || e[0] === 'target').at(-1);
  assert.ok(ramp && ramp[1] <= 0.001 && ramp[2] <= audio.ctx.currentTime + 0.15 + 1e-9, JSON.stringify(ramp));
  assert.equal(voice.wakeBus, null);
  voice.stopWake();   // twice, or with none playing: fine
});

test('muted, the wake-up sound makes nothing', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer, { muted: true });
  const since = audio.nodes.length;
  voice.play('wake-up', { duration: 1800 });
  assert.equal(audio.nodes.length, since);
  voice.stopWake();
});

test('a custom wake-up file also plays through the bus, so it can be cut short too', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer);
  voice.custom.set('wake-up', { duration: 2 });
  voice.play('wake-up', { duration: 1800 });
  const src = audio.nodes.filter(n => n.kind === 'source').at(-1);
  assert.equal(src.connections[0], voice.wakeBus);
});

test('every cue is documented and can be heard in the sound lab', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../docs/SOUNDS.md'), 'utf8');
  const lab = fs.readFileSync(path.join(__dirname, '../tools/sound-lab.html'), 'utf8');
  for (const cue of cues) {
    assert.match(doc, new RegExp('`' + cue + '`'), `${cue} in SOUNDS.md`);
    const label = cue.includes('-') ? `'${cue}':` : `${cue}:`;
    assert.ok(lab.includes(` ${label}`) || lab.includes(`\n${label}`), `${cue} labelled in the sound lab`);
  }
});

test('cut short, the wake-up sound leaves no ghost in the echo either', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer);
  const since = audio.nodes.length;
  voice.play('wake-up', { duration: 1800 });
  const send = voice.wakeSend;
  assert.ok(send, 'the wake sound has its own echo send');
  const made = audio.nodes.slice(since);
  for (const n of made) if (n !== send) assert.ok(!n.connections.includes(voice.space), 'every echo share goes through the wake send');
  voice.stopWake();
  const ramp = send.gain.events.at(-1);
  assert.ok(ramp[1] <= 0.001 && ramp[2] <= audio.ctx.currentTime + 0.15 + 1e-9, JSON.stringify(ramp));
  assert.equal(voice.wakeSend, null);
});
