'use strict';
// Her low UI sounds: the talk menu opening, picking chat or voice, sending a chat message, and
// "got it" when she stops listening to a voice request and starts thinking.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { loadRenderer } = require('./helpers/esm.js');
const { fakeVoice } = require('./helpers/fake-audio.js');

const source = file => fs.readFileSync(path.join(__dirname, '../src/renderer/js', file), 'utf8');
const uri = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const UI = ['menu-open', 'pick-chat', 'pick-voice', 'send', 'heard'];

test('the UI sounds are real cues, low: well under her usual sounds', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer);
  const level = cue => { const since = audio.nodes.length; voice.play(cue); return audio.peak(since); };
  const done = level('done');
  for (const cue of UI) {
    const p = level(cue);
    assert.ok(p > 0, `${cue} makes a sound`);
    assert.ok(p <= 0.04 && p < done, `${cue} peak ${p} (done ${done})`);
  }
});

async function talkMenu(stellaExtra = {}) {
  const handlers = {}, played = [];
  global.window = { addEventListener() {} };
  const { TalkMenu } = await import(uri(source('talk-menu.js').replace("'./welcome.js'", `'${uri(source('welcome.js'))}'`)));
  const buttons = ['text', 'voice'].map(mode => ({ dataset: { talk: mode }, setAttribute() {}, getBoundingClientRect: () => ({}) }));
  const el = { focus() {}, hidden: true, style: {}, offsetWidth: 236, offsetHeight: 120,
    querySelector: () => ({ textContent: '' }), querySelectorAll: () => buttons, contains: () => false,
    addEventListener: (event, handler) => { handlers[event] = handler; } };
  const stella = { wake() {}, head: () => ({ x: 400, top: 200, y: 220 }), view: { w: 800, h: 600 }, hit: () => false,
    voice: { play: (cue, opts) => played.push({ cue, opts }) }, ...stellaExtra };
  const menu = new TalkMenu({ el, stella, host: { focusOverlay() {} }, language: () => 'en', onChoose() {} });
  const pick = mode => handlers.click({ stopPropagation() {}, target: { closest: () => buttons.find(b => b.dataset.talk === mode) } });
  return { menu, played, pick };
}

test('left-click: the talk menu opening chimes softly', async () => {
  const { menu, played } = await talkMenu();
  menu.show();
  assert.deepEqual(played, [{ cue: 'menu-open', opts: { ambient: true } }]);
  menu.show();   // already open: no second chime
  assert.equal(played.length, 1);
});

test('picking chat or voice each has its own sound', async () => {
  for (const [mode, cue] of [['text', 'pick-chat'], ['voice', 'pick-voice']]) {
    const { menu, played, pick } = await talkMenu();
    menu.show(); pick(mode);
    assert.deepEqual(played.at(-1), { cue, opts: { ambient: true } });
  }
});

test('a menu that cannot open makes no sound', async () => {
  for (const blocked of [{ gaming: true }, { fullscreen: true }, { putAway: true }, { dragging: true }]) {
    const { menu, played } = await talkMenu(blocked);
    menu.show();
    assert.deepEqual(played, []);
  }
});

async function voiceCall() {
  const src = source('voice-call.js')
    .replace("import { MicrophoneCapture } from './microphone.js';", 'class MicrophoneCapture {}')
    .replace("import { speechDetector } from './speech-detector.js';", 'const speechDetector=()=>{};');
  global.window = global.document = { addEventListener() {} };
  const { VoiceCall } = await import(uri(src));
  const callbacks = {}, heard = [];
  const indicator = { hidden: true, dataset: {}, style: {}, addEventListener() {}, setAttribute() {}, getAttribute() {} };
  const speaker = { stop() {}, beginResponse() { this.response = {}; }, updateResponse() {} };
  const capture = { stream: {}, cancel() {}, start: async () => {} };
  const host = { onSpeechState: fn => { callbacks.speech = fn; }, onChatDelta() {}, speechStart: async () => ({ ok: true }),
    speechConversation: async () => ({ ok: true }), speechCancel() {}, speechReset() {}, speechAudio() {}, wakeEndSession() {},
    chatStop() {}, personalRoute: async () => ({ handled: false }), chatSend: async () => ({ ok: true, text: 'Sure.' }) };
  const call = new VoiceCall({ host, speaker, indicator, history: { history: [], trimHistory() {} }, captureFactory: () => capture,
    onHeard: () => heard.push(true), detectorFactory: async () => ({ start: async () => {}, pause: async () => {} }) });
  return { call, callbacks, heard, capture };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('when she stops listening to a request and starts thinking: one "got it"', async () => {
  const f = await voiceCall();
  try {
    await f.call.start({ id: 'call-1', capture: f.capture, text: '', complete: false });
    f.callbacks.speech({ id: 'call-1', type: 'final', text: 'what time is it?', complete: true });
    await tick(); await tick();
    assert.equal(f.heard.length, 1);
    f.call.turn = 123; f.call.audioPlaying = true;
    f.call.playback(false);   // her reply audio ends while a turn is still open: speaking → thinking
    assert.equal(f.heard.length, 1);
  } finally { f.call.end(); }
});

test('sending a chat message makes a small sound; her own programmatic sends do not', async () => {
  const src = source('chat.js')
    .replace("import { welcomePicker } from './welcome.js';", "const welcomePicker=()=>()=>'Hey.';")
    .replace("import { pick, fmt } from './util.js';", 'const pick = items => items[0]; const fmt = text => text;');
  const { Chat } = await import(uri(src));
  const played = [];
  let message;
  const panel = { chatInput: { focus() {} }, say: m => { message = m; return true; }, setActions() {}, hide() {},
    setChatBusy() {}, chatTurn() {}, stream() {}, setFace() {} };
  const chat = new Chat({ panel, stella: { wake() {}, towardCenter() {}, perform() {}, pulse() {} },
    voice: { play: (cue, opts) => played.push({ cue, opts }), spoken: { stop() {} } },
    brain: { lang: 'en', t: { chat: { ok: 'OK', hello: ['Hi'], again: ['Hi'] } }, integrationActivity: () => '' },
    host: { onChatDelta() {}, focusOverlay() {}, openApps: async () => [], personalRoute: async () => ({ handled: false }),
      chatSend: async () => ({ ok: true, text: 'Hello.' }) } });
  chat.persona = () => 'Persona';
  await chat.start();
  await message.onSend('hello');
  assert.deepEqual(played.filter(p => p.cue === 'send'), [{ cue: 'send', opts: { ambient: true } }]);
  await chat.send('/review today');
  assert.equal(played.filter(p => p.cue === 'send').length, 1);
});

test('the control room sounds are the quietest of all', async () => {
  const { voice, audio } = await fakeVoice(loadRenderer);
  const level = cue => { const since = audio.nodes.length; voice.play(cue); return audio.peak(since); };
  const quietestUI = Math.min(...UI.map(level));
  for (const cue of ['room-open', 'toggle-on', 'toggle-off']) {
    const p = level(cue);
    assert.ok(p > 0 && p <= 0.02 && p < quietestUI, `${cue} peak ${p} (quietest UI ${quietestUI})`);
  }
});

test('the control room window may play sound without a click first, and can list custom sounds', () => {
  const win = fs.readFileSync(path.join(__dirname, '../src/main/settings-window.js'), 'utf8');
  assert.match(win, /autoplayPolicy: 'no-user-gesture-required'/);
  assert.match(win, /settings:shown/);
  const preload = fs.readFileSync(path.join(__dirname, '../src/settings-preload.js'), 'utf8');
  assert.match(preload, /onShown/);
  assert.match(preload, /listSounds: \(\) => ipcRenderer\.invoke\('sounds:list'\)/);
});
