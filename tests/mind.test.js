'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MindStore } = require('../src/main/mind-store');
const { Urge } = require('../src/main/mind-urge');
const { Mind, BUSY_PAUSE } = require('../src/main/mind');

const MINUTE = 60_000;
// Distinct words so composeLine's repetition filter never drops a fake line.
const LINES = ['Have you tried the lantern stalls tonight?', 'Something about rainy afternoons feels cozy.',
  'Your build finished without complaints, nice.', 'Want to sketch a tiny robot together?',
  'Clouds look like dragons outside today.', 'Coffee break sounds tempting right about now.'];

function fixture({ cfg = {}, urge: urgeOptions = {}, vectors = {}, canRun, interestRows = [], codex, local } = {}) {
  const clock = { now: 1_000_000 };
  const now = () => clock.now;
  const settings = () => ({ lang: 'en', privacy: { memoryEnabled: true }, ...cfg });
  const store = new MindStore({ file: ':memory:', now });
  const urge = new Urge({ now, ...urgeOptions });
  const thoughts = [];
  const thinker = { triggers: [], steps: 0, lastThoughtAt: null, cancelled: 0,
    trigger(reason, detail) { this.triggers.push([reason, detail]); },
    async step() { this.steps++; return thoughts.shift() || null; },
    cancel() { this.cancelled++; }, clear() { this.cleared = (this.cleared || 0) + 1; } };
  const interests = { rows: interestRows, calls: [],
    candidates() { return this.rows; }, progress() { return []; }, active() { return this.rows; },
    route(text) { this.calls.push(text); return { handled: true, text: 'Companion interest updated.' }; } };
  const journal = { updates: [], allowed: () => true, conversationCandidates: () => [], list: () => [],
    update(id, status) { this.updates.push([id, status]); return true; } };
  const notifications = [];
  let said = 0;
  const embedFn = async text => vectors[text] || null;
  const mind = new Mind({ store, thinker, urge, settings, journal, interests, now, embedFn,
    canRun: canRun || (() => true), blockedReason: () => 'blocked',
    notify: (text, opts) => { notifications.push({ text, opts }); return true; },
    codex: codex || (async () => JSON.stringify({ speak: true, message: LINES[said++ % LINES.length] })),
    local: local || (async () => { throw Error('local unavailable'); }) });
  return { mind, store, urge, thinker, thoughts, interests, journal, notifications, clock, settings };
}
const thought = (...candidates) => ({ candidates, beliefs: [] });
const share = (topic, value = 0.9, kind = 'share') => ({ kind, topic, content: `I keep thinking about ${topic}.`, value });

test('a strong thought is spoken without any timer', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), true);
  assert.equal(f.notifications.length, 1);
});

test('nothing is said while canRun is false, but the event is recorded', async () => {
  const f = fixture({ canRun: () => false });
  f.mind.observe('presence', { state: 'return', awayMs: 6 * MINUTE });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), false);
  assert.ok(f.store.events().length > 0);
  assert.equal(f.notifications.length, 0);
});

test('"olvídate de eso" after an interest dismisses it everywhere and it never returns', async () => {
  const f = fixture({ cfg: { lang: 'es' }, urge: { threshold: 0.75 },
    interestRows: [{ id: 1, focus: 'night market', question: 'What would a night market for robots sell?', status: 'curious', mentions: 0 }] });
  assert.equal(await f.mind.run(), true);
  const { replyTo } = f.notifications[0].opts;
  const reply = await f.mind.respond('olvídate de eso', replyTo);
  assert.equal(reply.handled, true);
  assert.deepEqual(f.interests.calls, ['/interests dismiss 1']);
  assert.ok(!f.store.topics().some(t => t.label === 'night market'));
  f.interests.rows = [{ id: 1, focus: 'night market', question: 'Which stall at the night market glows brightest?', status: 'curious', mentions: 1 }];
  for (let i = 0; i < 5; i++) { f.clock.now += MINUTE; await f.mind.run(); }
  assert.equal(f.notifications.length, 1);
});

test('dismissal spreads to near-duplicates and /mind restore brings both back', async () => {
  const f = fixture({ vectors: { 'night market': [1, 0, 0], 'memory market': [1, 0, 0] } });
  f.thoughts.push(thought(share('night market', 0.9), share('memory market', 0.3, 'question')));
  assert.equal(await f.mind.run(), true);
  const night = f.store.topics().find(t => t.label === 'night market');
  await f.mind.respond('forget that', f.notifications[0].opts.replyTo);
  assert.deepEqual(f.store.topics(), []);
  const listed = f.mind.route('/mind suppressed').text;
  assert.match(listed, /night market/); assert.match(listed, /memory market/);
  assert.equal(f.mind.route(`/mind restore ${night.id}`).handled, true);
  assert.deepEqual(f.store.topics().map(t => t.label).sort(), ['memory market', 'night market']);
});

test('engaged raises and ignored lowers the topic weight', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  const reply = await f.mind.respond('I really like that idea, tell me more about how it would look', f.notifications[0].opts.replyTo);
  assert.equal(reply, null);
  assert.equal(f.store.topics().find(t => t.label === 'lantern festival').weight, 1.3);
  f.clock.now += 46_000;
  f.thoughts.push(thought(share('rainy afternoons', 0.9)));
  assert.equal(await f.mind.run(), true);
  f.clock.now += 10 * MINUTE;
  await f.mind.run();
  assert.equal(f.store.topics().find(t => t.label === 'rainy afternoons').weight, 0.85);
});

test('memoryEnabled off: observe records nothing and run returns false', async () => {
  const f = fixture({ cfg: { privacy: { memoryEnabled: false } } });
  f.mind.observe('activity', { app: 'code', category: 'coding' });
  f.mind.hear('hello there');
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), false);
  assert.deepEqual(f.store.events(), []);
  assert.equal(f.thinker.steps, 0);
  assert.equal(f.notifications.length, 0);
});

test('both composers failing keeps the candidate and does not throw', async () => {
  let codexUp = false;
  const f = fixture({ codex: async () => {
    if (!codexUp) throw Error('codex down');
    return JSON.stringify({ speak: true, message: 'The lantern stalls open at dusk.' });
  } });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), false);
  assert.equal(f.notifications.length, 0);
  assert.deepEqual(f.urge.current().map(c => c.content), ['I keep thinking about lantern festival.']);
  codexUp = true;
  assert.equal(await f.mind.run(), true);
  assert.equal(f.notifications.length, 1);
});

test('gaming mode blocks speech but not recording', async () => {
  const f = fixture({ cfg: { gamingMode: true } });
  f.mind.canRun = () => !f.settings().gamingMode;
  f.mind.observe('activity', { app: 'game.exe', category: 'gaming' });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(f.mind.enabled(), true);
  assert.equal(await f.mind.run(), false);
  assert.equal(f.notifications.length, 0);
  assert.equal(f.store.events({ kind: 'activity' }).length, 1);
  assert.deepEqual(f.store.topics().map(t => t.label), ['lantern festival']);
});

test('hear stores only a word count and passes the text to the thinker', () => {
  const f = fixture();
  f.mind.hear('I am heading to the gym now');
  assert.deepEqual(f.store.events().map(e => e.data), [{ from: 'owner', words: 7 }]);
  assert.deepEqual(f.thinker.triggers, [['heard', { heard: 'I am heading to the gym now' }]]);
});

test('observe triggers on return, category change, replies and told; titles are not stored', () => {
  const f = fixture();
  f.mind.observe('presence', { state: 'return', awayMs: 2 * MINUTE });
  f.mind.observe('presence', { state: 'return', awayMs: 6 * MINUTE });
  f.mind.observe('activity', { app: 'code', category: 'coding', title: 'secret.txt' });
  f.mind.observe('activity', { app: 'code', category: 'coding' });
  f.mind.observe('told', { text: 'back from the gym' });
  assert.deepEqual(f.thinker.triggers.map(([reason]) => reason), ['return', 'activity', 'told']);
  assert.ok(!JSON.stringify(f.store.events()).includes('secret'));
});

test('observeIdle emits away and return presence events', () => {
  const f = fixture();
  f.mind.observeIdle(400);
  f.clock.now += 10 * MINUTE;
  f.mind.observeIdle(2);
  const presence = f.store.events({ kind: 'presence' }).map(e => e.data);
  assert.equal(presence[0].state, 'away');
  assert.equal(presence[1].state, 'return');
  assert.equal(presence[1].awayMs, 400_000 + 10 * MINUTE);
  assert.equal(f.thinker.triggers[0][0], 'return');
});

test('"not now" defers speech and drops the candidate; explain names the topic', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  const { replyTo } = f.notifications[0].opts;
  assert.match(f.mind.explain('Why did you bring that up?', replyTo).text, /lantern festival/);
  const reply = await f.mind.respond('not now', replyTo);
  assert.equal(reply.pursuitFeedback, true);
  f.clock.now += BUSY_PAUSE * MINUTE - 1;
  f.thoughts.push(thought(share('rainy afternoons', 0.9)));
  assert.equal(await f.mind.run(), false);
  f.clock.now += 1;
  assert.equal(await f.mind.run(), true);
});

test('route answers /mind, natural questions and /mind reset', async () => {
  const f = fixture();
  f.thoughts.push({ candidates: [share('lantern festival', 0.2)], beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }] });
  await f.mind.run();
  assert.equal(f.store.events({ kind: 'told' }).length, 1);
  assert.match(f.mind.route('/mind').text, /lantern festival/);
  assert.match(f.mind.route('What do you know about me?').text, /gym on Mondays/);
  assert.match(f.mind.route("What's on your mind?").text, /lantern festival/);
  assert.equal(f.mind.route('hello'), null);
  f.mind.route('/mind reset');
  assert.deepEqual(f.store.topics(), []);
  assert.deepEqual(f.urge.current(), []);
});

test('a forgotten told belief fed again records no new told event', async () => {
  const f = fixture();
  const belief = { text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' };
  f.thoughts.push({ candidates: [], beliefs: [belief] });
  await f.mind.run();
  assert.equal(f.store.events({ kind: 'told' }).length, 1);
  f.store.forgetBelief(f.store.beliefs()[0].id);
  f.thoughts.push({ candidates: [], beliefs: [belief] });
  await f.mind.run();
  assert.equal(f.store.events({ kind: 'told' }).length, 1);
  assert.deepEqual(f.store.beliefs(), []);
});

test('Spanish questions with an opening ¿ are answered', async () => {
  const f = fixture({ cfg: { lang: 'es' } });
  f.thoughts.push({ candidates: [share('lantern festival', 0.2)], beliefs: [{ text: 'Va al gimnasio los lunes.', confidence: 0.8, source: 'told' }] });
  await f.mind.run();
  assert.match(f.mind.route('¿Qué sabes de mí?').text, /gimnasio los lunes/);
  assert.match(f.mind.route('¿En qué estás pensando?').text, /lantern festival/);
  assert.match(f.mind.route('¿Qué tienes en mente?').text, /lantern festival/);
});

test('/mind reset during an in-flight thought cancels it, clears pending triggers and absorbs nothing', async () => {
  const f = fixture();
  let release;
  f.thinker.step = () => new Promise(resolve => { release = resolve; });
  const work = f.mind.run();
  await new Promise(r => setImmediate(r));
  f.mind.route('/mind reset');
  assert.equal(f.thinker.cancelled, 1);
  assert.equal(f.thinker.cleared, 1);
  release({ candidates: [share('lantern festival', 0.9)],
    beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }] });
  assert.equal(await work, false);
  assert.deepEqual(f.store.topics(), []);
  assert.deepEqual(f.store.beliefs(), []);
  assert.deepEqual(f.store.events({ kind: 'told' }), []);
  assert.equal(f.notifications.length, 0);
});
