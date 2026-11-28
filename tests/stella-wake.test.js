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
