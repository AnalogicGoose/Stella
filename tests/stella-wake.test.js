'use strict';
// Her wake-up intro ("powering on"): the ember beats twice, the globe is scanned awake, the ring draws
// itself, the blades shoot out with their LEDs blinking on, and she settles into her normal self.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadRenderer } = require('./helpers/esm.js');

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const IDLE = { name: null, envelope: 0, energy: 0.5 };
const blend = { listen: 0, think: 0, speak: 0, rest: 0, level: 0 };

async function look() { return loadRenderer('stella/wake.js'); }

test('the intro lasts 1.8 s', async () => {
  const { WAKE_MS } = await look();
  assert.equal(WAKE_MS, 1800);
});

test('at the start only the ember shows', async () => {
  const { wakeLook } = await look();
  const w = wakeLook(0);
  assert.ok(w.point.alpha > 0);
  assert.equal(w.heart, 0); assert.equal(w.arc, 0); assert.equal(w.grow, 0); assert.equal(w.dots, 0);
  assert.equal(w.leds.length, 8);
  for (const led of w.leds) assert.ok(led === 0 || led === 0.15, `led ${led}`);
});

test('the ember beats twice', async () => {
  const { wakeLook } = await look();
  const a = p => wakeLook(p).point.alpha;
  assert.ok(a(0.078) > a(0.14), 'first beat');
  assert.ok(a(0.195) > a(0.14), 'second beat');
});

test('the ring draws itself around between p .45 and .66', async () => {
  const { wakeLook } = await look();
  near(wakeLook(0.45).arc, 0, 1e-9, 'arc at .45');
  let last = -1;
  for (let p = 0.46; p < 0.66; p += 0.02) { const arc = wakeLook(p).arc; assert.ok(arc > last, `arc grows at ${p}`); last = arc; }
  near(wakeLook(0.66).arc, 1, 1e-9, 'arc at .66');
});

test('the blades shoot out past full length, then settle', async () => {
  const { wakeLook } = await look();
  let peak = 0;
  for (let p = 0.62; p <= 0.86; p += 0.005) peak = Math.max(peak, wakeLook(p).grow);
  assert.ok(peak >= 1.05 && peak <= 1.15, `overshoot ${peak}`);
  for (const p of [0.86, 0.9, 0.99]) near(wakeLook(p).grow, 1, 0.01, `grow at ${p}`);
});

test('the LEDs light one after another: blade, stick, blade, stick…', async () => {
  const { wakeLook } = await look();
  const firstLit = i => { for (let p = 0; p <= 1; p += 0.002) if (wakeLook(p).leds[i] === 1) return p; return Infinity; };
  let prev = -1;
  for (let i = 0; i < 8; i++) { const at = firstLit(i); assert.ok(at >= prev && at < 1, `led ${i} lights at ${at}`); prev = at; }
});

test('the scan crosses the globe between p .2 and .5; the flash comes near .86', async () => {
  const { wakeLook } = await look();
  near(wakeLook(0.2).reveal, 0, 1e-9, 'reveal start'); near(wakeLook(0.5).reveal, 1, 1e-9, 'reveal end');
  let best = 0, at = 0;
  for (let p = 0; p < 1; p += 0.005) if (wakeLook(p).flash > best) { best = wakeLook(p).flash; at = p; }
  near(at, 0.86, 0.01, 'flash peak');
});

test('the intro ends exactly on her normal look', async () => {
  const { wakeLook } = await look();
  assert.equal(wakeLook(1), null);
  const w = wakeLook(0.999);
  near(w.arc, 1, 0.02, 'arc'); near(w.grow, 1, 0.02, 'grow'); near(w.dots, 1, 0.02, 'dots');
  near(w.heart, 1, 0.02, 'heart'); near(w.flash, 0, 0.02, 'flash'); near(w.point.alpha, 0, 0.02, 'point');
  near(w.reveal, 1, 0.02, 'reveal');
  for (const led of w.leds) near(led, 1, 0.02, 'led');
});

test('the heart flickers on the same way every time', async () => {
  const { wakeLook } = await look();
  for (const p of [0.25, 0.26, 0.3, 0.35]) assert.deepEqual(wakeLook(p), wakeLook(p));
  assert.ok(wakeLook(0.26).heart < wakeLook(0.25).heart, 'a flicker dip');
});

async function sceneWith(wake) {
  const m = await loadRenderer('stella/scene.js');
  return m.buildScene({ s: 360, t: 0, clock: new m.SceneClock(), blend, idle: IDLE, motions: {}, aim: null, reduced: false, fold: 0, wake });
}

test('no wake look leaves her scene untouched', async () => {
  const m = await loadRenderer('stella/scene.js');
  const plain = m.buildScene({ s: 360, t: 0, clock: new m.SceneClock(), blend, idle: IDLE, motions: {}, aim: null, reduced: false, fold: 0 });
  assert.deepEqual(await sceneWith(null), plain);
  assert.equal(plain.ring.arc, 1);
  assert.equal(plain.globe.reveal, -1);
});

test('halfway through, the ring is partly drawn and the blades have not grown yet', async () => {
  const { wakeLook } = await look();
  const sc = await sceneWith(wakeLook(0.5));
  assert.ok(sc.ring.arc > 0 && sc.ring.arc < 1, `arc ${sc.ring.arc}`);
  for (const b of sc.blades) near(b.rOut, b.rIn, 1e-6, 'blade not grown');
  assert.equal(sc.globe.reveal, 1);
});

test('at the start the scene is just the ember', async () => {
  const { wakeLook } = await look();
  const sc = await sceneWith(wakeLook(0.078));
  assert.ok(sc.point.alpha > 0.5);
  assert.equal(sc.globe.heart.alpha, 0);
  for (const b of [...sc.blades, ...sc.sticks]) assert.equal(b.alpha, 0);
  for (const d of sc.dots) assert.equal(d.alpha, 0);
});

// ---- running it: Stella.wakeUp ----

const listeners = () => {
  const on = {};
  return { on, addEventListener: (type, fn) => { on[type] = fn; }, setPointerCapture() {}, releasePointerCapture() {},
    hasPointerCapture: () => false, style: {} };
};

async function make(o = {}) {
  const { Stella } = await loadRenderer('stella/stella.js');
  const clock = { t: 1000 };
  const frames = [], draws = [], cues = [], stops = [];
  const renderer = { setSize(css) { this.size = css; }, draw(scene) { draws.push({ at: clock.t, scene }); } };
  const voice = { play: (cue, opts) => cues.push({ cue, opts }), stopWake: () => stops.push(clock.t) };
  const stella = new Stella({
    root: listeners(), canvas: listeners(), voice, renderer,
    now: () => clock.t, schedule: fn => frames.push(fn), random: () => 0.5,
    reduced: () => !!o.reduced, saveAnchor() {}, view: { w: 1920, h: 1080 }, wander: false,
  });
  const step = (ms = 1000 / 60, n = 1) => {
    for (let i = 0; i < n; i++) { clock.t += ms; const fn = frames.shift(); if (fn) fn(clock.t); }
  };
  const run = ms => step(1000 / 60, Math.ceil(ms / (1000 / 60)));
  return { stella, clock, step, run, draws, cues, stops };
}
const wakeCues = cues => cues.filter(c => c.cue === 'wake-up');

test('wakeUp plays the intro once, with its sound, and ends on her normal look', async () => {
  const { stella, run, draws, cues } = await make();
  let done = false;
  stella.wakeUp({ x: 900, y: 500 }).then(() => { done = true; });
  assert.deepEqual(wakeCues(cues), [{ cue: 'wake-up', opts: { duration: 1800 } }]);
  assert.equal(stella.waking, true);
  run(900);
  assert.ok(draws.some(d => d.scene.ring.arc > 0 && d.scene.ring.arc < 1), 'the ring draws itself');
  run(1000);
  await Promise.resolve();
  assert.equal(done, true);
  assert.equal(stella.waking, false);
  const last = draws.at(-1).scene;
  assert.equal(last.ring.arc, 1); assert.equal(last.globe.reveal, -1);
  assert.ok(last.blades.every(b => b.alpha > 0.5));
  assert.equal(wakeCues(cues).length, 1);
});

test('her spin carries on without a jump when the intro ends', async () => {
  const { stella, run, step, draws } = await make();
  stella.wakeUp({ x: 900, y: 500 });
  run(1700);
  const before = draws.length;
  run(300);
  const angles = draws.slice(before - 3).map(d => d.scene.blades[0].angle);
  const steps = angles.slice(1).map((a, i) => Math.abs(Math.atan2(Math.sin(a - angles[i]), Math.cos(a - angles[i]))));
  assert.ok(Math.max(...steps) < 0.1, `largest step ${Math.max(...steps)}`);
});

test('finishing early jumps to her normal look and fades the sound', async () => {
  const { stella, run, step, draws, stops } = await make();
  let done = false;
  stella.wakeUp({ x: 900, y: 500 }).then(() => { done = true; });
  run(500);
  stella.finishWake();
  await Promise.resolve();
  assert.equal(done, true);
  assert.equal(stops.length, 1);
  step();
  assert.equal(draws.at(-1).scene.ring.arc, 1);
});

test('a click on her mid-intro finishes it', async () => {
  const { stella, run, stops } = await make();
  stella.wakeUp({ x: 900, y: 500 });
  run(400);
  stella.root.on.pointerdown({ button: 0, clientX: 900, clientY: 500, pointerId: 1 });
  assert.equal(stella.waking, false);
  assert.equal(stops.length, 1);
});

test('unseen at launch (fullscreen app, hidden): no intro and no sound', async () => {
  for (const unseen of [s => { s.hidden = true; }, s => { s.fullscreenProgress = 1; }]) {
    const { stella, run, cues } = await make();
    unseen(stella);
    let done = false;
    stella.wakeUp({ x: 900, y: 500 }).then(() => { done = true; });
    run(100);
    await new Promise(r => setTimeout(r, 0));
    assert.equal(done, true);
    assert.equal(stella.waking, false);
    assert.equal(wakeCues(cues).length, 0);
  }
});

test('reduced motion: she fades in, the sound still plays once', async () => {
  const { stella, run, draws, cues } = await make({ reduced: true });
  stella.wakeUp({ x: 900, y: 500 });
  run(100);
  assert.ok(Number(stella.root.style.opacity) < 1, `opacity ${stella.root.style.opacity}`);
  assert.ok(draws.every(d => d.scene.ring.arc === 1), 'no intro shapes');
  run(500);
  assert.equal(stella.waking, false);
  assert.equal(Number(stella.root.style.opacity), 1);
  assert.equal(wakeCues(cues).length, 1);
});

test('she does not wander off while waking up', async () => {
  const { stella, run } = await make();
  const calls = [];
  stella.wander = true;
  const orig = stella.traveler.wander.bind(stella.traveler);
  stella.traveler.wander = (now, ok) => { calls.push(ok); return orig(now, false); };
  stella.wakeUp({ x: 900, y: 500 });
  run(1000);
  assert.ok(calls.length > 0 && calls.every(ok => ok === false));
});

test('put away during the intro: it finishes first, then she curls up', async () => {
  const { stella, run } = await make();
  stella.wakeUp({ x: 900, y: 500 });
  run(300);
  stella.stow();
  assert.equal(stella.waking, false);
  run(1700);
  await Promise.resolve();
  assert.equal(stella.stowed, true);
});

test('her dark backing and unlit LEDs fade in with her heart, not before', async () => {
  const { wakeLook } = await look();
  assert.equal(wakeLook(0.08).backing, 0);
  assert.ok(wakeLook(0.3).backing > 0 && wakeLook(0.3).backing < 1);
  near(wakeLook(0.999).backing, 1, 1e-9, 'backing at the end');
  assert.equal((await sceneWith(null)).backing, 1);
  assert.equal((await sceneWith(wakeLook(0.08))).backing, 0);
  assert.equal((await sceneWith(wakeLook(0.08))).ambient, 0);
  const finish = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/js/stella/finish.js'), 'utf8');
  assert.match(finish, /scene\.backing/);
});

// ---- review fixes ----

test('a fullscreen app known at launch (not yet faded): no intro and no sound', async () => {
  const { stella, run, cues } = await make();
  stella.fullscreen = true;   // FullscreenPresence.setState sets this at once; the progress animates later
  stella.wakeUp({ x: 900, y: 500 });
  run(50);
  assert.equal(stella.waking, false);
  assert.equal(wakeCues(cues).length, 0);
});

test('a game starting or fullscreen during the intro cuts it short, sound included', async () => {
  for (const interrupt of [s => s.gamingDeparture(), s => s.letGoAll()]) {
    const { stella, run, stops } = await make();
    stella.wakeUp({ x: 900, y: 500 });
    run(400);
    interrupt(stella);
    assert.equal(stella.waking, false);
    assert.equal(stops.length, 1);
  }
});

test('wakeReady waits for the fullscreen state and a shown window, but never long', async () => {
  const { wakeReady } = await look();
  const doc = { hidden: true, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, removeEventListener() {} };
  let known; const state = new Promise(r => { known = r; });
  let done = false;
  const p = wakeReady({ known: state, doc, timeout: 300 }).then(() => { done = true; });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(done, false, 'waits for the fullscreen state');
  known();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(done, false, 'waits for the window to be shown');
  doc.hidden = false; doc.listeners.visibilitychange();
  await p;
  assert.equal(done, true);
  const t0 = Date.now();
  await wakeReady({ known: new Promise(() => {}), doc: { hidden: true, addEventListener() {}, removeEventListener() {} }, timeout: 100 });
  assert.ok(Date.now() - t0 < 400, 'gives up after the timeout');
});

test('the app waits for wakeReady and warms the audio before she wakes', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/js/app.js'), 'utf8');
  const entrance = app.slice(app.indexOf('// entrance:'), app.indexOf("host.companionEvent?.('startup')"));
  assert.match(entrance, /await wakeReady\(/);
  assert.match(entrance, /voice\.ensure\(\)/);
  const presence = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/js/fullscreen-presence.js'), 'utf8');
  assert.match(presence, /finishWake/);
  assert.match(presence, /this\.ready = /);
});
