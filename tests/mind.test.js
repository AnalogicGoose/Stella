'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MindStore } = require('../src/main/mind-store');
const { Urge } = require('../src/main/mind-urge');
const { Mind, BUSY_PAUSE } = require('../src/main/mind');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// A fixed local morning, so "first return of the day" (after 04:00 local) is predictable.
const TEN_AM = new Date(2026, 11, 3, 10, 0, 0).getTime();
// Distinct words so composeLine's repetition filter never drops a fake line.
const LINES = ['Have you tried the lantern stalls tonight?', 'Something about rainy afternoons feels cozy.',
  'Your build finished without complaints, nice.', 'Want to sketch a tiny robot together?',
  'Clouds look like dragons outside today.', 'Coffee break sounds tempting right about now.'];

function fixture({ cfg = {}, urge: urgeOptions = {}, vectors = {}, canRun, interestRows = [], codex, local,
  file = ':memory:', start = 1_000_000 } = {}) {
  const clock = { now: start };
  const now = () => clock.now;
  const settings = () => ({ lang: 'en', privacy: { memoryEnabled: true }, ...cfg });
  const store = new MindStore({ file, now });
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
const thought = (...candidates) => ({ candidates, beliefs: [], gaps: [] });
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
  // Her own interests are worth 0.3 (pull 0.6), so a lower threshold lets one speak here.
  const f = fixture({ cfg: { lang: 'es' }, urge: { threshold: 0.5 },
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
  // The failure backoff holds the candidate for 3 minutes.
  assert.equal(await f.mind.run(), false);
  f.clock.now += 3 * MINUTE;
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

test('observe triggers on return, category change, replies and told; titles are stored capped', () => {
  const f = fixture();
  f.mind.observe('presence', { state: 'return', awayMs: 2 * MINUTE });
  f.mind.observe('presence', { state: 'return', awayMs: 6 * MINUTE });
  f.mind.observe('activity', { app: 'code', category: 'coding', title: 'notes.txt' });
  f.mind.observe('activity', { app: 'code', category: 'coding', title: 'x'.repeat(300) });
  f.mind.observe('activity', { app: 'code', category: 'coding', title: null });
  f.mind.observe('told', { text: 'back from the gym' });
  assert.deepEqual(f.thinker.triggers.map(([reason]) => reason), ['return', 'activity', 'told']);
  const titles = f.store.events({ kind: 'activity' }).map(e => e.data.title);
  assert.deepEqual(titles, ['notes.txt', 'x'.repeat(200), undefined]);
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
  f.thoughts.push({ candidates: [share('lantern festival', 0.2)], beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }], gaps: [] });
  await f.mind.run();
  // A told belief records no told event of its own; only an answer to her question does.
  assert.equal(f.store.events({ kind: 'told' }).length, 0);
  assert.match(f.mind.route('/mind').text, /lantern festival/);
  assert.match(f.mind.route('What do you know about me?').text, /gym on Mondays/);
  assert.match(f.mind.route("What's on your mind?").text, /lantern festival/);
  assert.equal(f.mind.route('hello'), null);
  f.mind.route('/mind reset');
  assert.deepEqual(f.store.topics(), []);
  assert.deepEqual(f.urge.current(), []);
});

test('told beliefs record no told events, and a forgotten one fed again stays forgotten', async () => {
  const f = fixture();
  const belief = { text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' };
  f.thoughts.push({ candidates: [], beliefs: [belief], gaps: [] });
  await f.mind.run();
  assert.equal(f.store.beliefs().length, 1);
  f.store.forgetBelief(f.store.beliefs()[0].id);
  f.thoughts.push({ candidates: [], beliefs: [belief], gaps: [] });
  await f.mind.run();
  assert.deepEqual(f.store.events({ kind: 'told' }), []);
  assert.deepEqual(f.store.beliefs(), []);
});

test('Spanish questions with an opening ¿ are answered', async () => {
  const f = fixture({ cfg: { lang: 'es' } });
  f.thoughts.push({ candidates: [share('lantern festival', 0.2)], beliefs: [{ text: 'Va al gimnasio los lunes.', confidence: 0.8, source: 'told' }], gaps: [] });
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
    beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }], gaps: [] });
  assert.equal(await work, false);
  assert.deepEqual(f.store.topics(), []);
  assert.deepEqual(f.store.beliefs(), []);
  assert.deepEqual(f.store.events({ kind: 'told' }), []);
  assert.equal(f.notifications.length, 0);
});

// --- Final review fixes ---

const ORDINARY = ["don't forget it, I want to keep working on that", "I don't care about the price, I want it",
  'drop it in the downloads folder please', "I was busy all day building it, it's going great", 'see you later!'];
for (const text of ORDINARY) for (const matched of [true, false]) {
  test(`${matched ? 'a reply' : 'a message'} "${text}" neither dismisses nor defers`, async () => {
    const f = fixture();
    f.thoughts.push(thought(share('lantern festival', 0.9)));
    await f.mind.run();
    const { replyTo } = f.notifications[0].opts;
    assert.equal(await f.mind.respond(text, matched ? replyTo : undefined), null);
    assert.deepEqual(f.store.topics().map(t => t.label), ['lantern festival']);
    assert.equal(f.mind.deferredUntil, 0);
    const reactions = f.store.events({ kind: 'talk' }).map(e => e.data.reaction).filter(Boolean);
    if (matched) assert.ok(reactions.length === 1 && ['engaged', 'short'].includes(reactions[0]), reactions.join());
    else { assert.deepEqual(reactions, []); assert.notEqual(f.mind.lastRaised, null); }
  });
}

test('a short standalone "forget that" without replyTo still dismisses inside the window', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  assert.equal(await f.mind.respond('can you open spotify', undefined), null);
  const reply = await f.mind.respond('forget that', undefined);
  assert.equal(reply.handled, true);
  assert.equal(reply.endVoice, true);
  assert.deepEqual(f.store.topics(), []);
});

test('slash commands are never reactions and keep her line open', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  const { replyTo } = f.notifications[0].opts;
  assert.equal(await f.mind.respond('/interests dismiss 1', replyTo), null);
  assert.notEqual(f.mind.lastRaised, null);
  assert.equal(f.store.events({ kind: 'talk' }).filter(e => e.data.reaction).length, 0);
});

test('later replies end the voice turn', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  const reply = await f.mind.respond('not now', f.notifications[0].opts.replyTo);
  assert.equal(reply.endVoice, true);
});

test('a declined line drops the pick and is not recomposed for 30 minutes', async () => {
  let calls = 0;
  const f = fixture({ codex: async () => { calls++; return JSON.stringify({ speak: false, message: '' }); } });
  f.thoughts.push(thought(share('rainy days', 0.9)));
  for (let i = 0; i < 100; i++) { await f.mind.run(); f.clock.now += 15_000; }
  assert.equal(calls, 1);
  assert.deepEqual(f.urge.current(), []);
  f.thoughts.push(thought(share('rainy days', 0.9)));
  await f.mind.run();
  assert.equal(calls, 1, 'the thinker cannot re-add it inside the backoff');
  f.clock.now += 6 * MINUTE;
  f.thoughts.push(thought(share('rainy days', 0.9)));
  await f.mind.run();
  assert.equal(calls, 2);
});

test('a local decline after a Codex failure is not retried every poll', async () => {
  let localCalls = 0;
  const f = fixture({ local: async () => { localCalls++; return JSON.stringify({ speak: false, message: '' }); } });
  f.mind.codex = async () => { throw Error('quota'); };
  f.thoughts.push(thought(share('sunny days', 0.9)));
  for (let i = 0; i < 40; i++) { await f.mind.run(); f.clock.now += 15_000; }
  assert.equal(localCalls, 1);
});

test('cancel during compose resolves run promptly with no local call', async () => {
  let localCalls = 0, started;
  const begun = new Promise(resolve => { started = resolve; });
  const f = fixture({ codex: (req, signal) => { started(signal); return new Promise(() => {}); },
    local: async () => { localCalls++; return JSON.stringify({ speak: true, message: 'Hello there.' }); } });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  const work = f.mind.run();
  const signal = await begun;
  f.mind.cancel();
  assert.equal(signal.aborted, true);
  assert.equal(await work, false);
  assert.equal(localCalls, 0);
  assert.equal(f.notifications.length, 0);
});

test('a lock while away still reports the return on unlock', () => {
  const f = fixture();
  f.mind.observeIdle(400);
  f.clock.now += 5 * MINUTE;
  f.mind.observeIdle(null);
  f.mind.observeSession('lock-screen');
  f.mind.observeIdle(null);
  f.clock.now += 20 * MINUTE;
  f.mind.observeSession('unlock-screen');
  const presence = f.store.events({ kind: 'presence' }).map(e => e.data);
  assert.deepEqual(presence.map(p => p.state), ['away', 'return']);
  assert.equal(presence[1].awayMs, 400_000 + 25 * MINUTE);
  f.mind.observeIdle(2);
  assert.equal(f.store.events({ kind: 'presence' }).length, 2, 'the return is reported once');
});

test('idle dropping from 400 to 45 seconds reports the return', () => {
  const f = fixture();
  f.mind.observeIdle(400);
  f.clock.now += MINUTE;
  f.mind.observeIdle(45);
  assert.deepEqual(f.store.events({ kind: 'presence' }).map(e => e.data.state), ['away', 'return']);
});

test('a new line settles the unanswered previous one as ignored', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), true);
  f.clock.now += 46_000;
  f.thoughts.push(thought(share('rainy afternoons', 0.9)));
  assert.equal(await f.mind.run(), true);
  assert.equal(f.store.topics().find(t => t.label === 'lantern festival').weight, 0.85);
  assert.deepEqual(f.store.events({ kind: 'talk' }).filter(e => e.data.reaction).map(e => e.data.reaction), ['ignored']);
});

test('dismissing a topic also dismisses the interest row of a spread near-duplicate', async () => {
  const f = fixture({ vectors: { 'night market': [1, 0, 0], 'robot bazaar': [1, 0, 0] },
    interestRows: [{ id: 1, focus: 'night market', question: 'What would a night market for robots sell?', status: 'curious', mentions: 0 }] });
  f.thoughts.push(thought(share('robot bazaar', 0.9)));
  assert.equal(await f.mind.run(), true);
  assert.match(f.notifications[0].text, /./);
  await f.mind.respond('forget that', f.notifications[0].opts.replyTo);
  assert.deepEqual(f.interests.calls, ['/interests dismiss 1']);
  assert.deepEqual(f.store.topics(), []);
});

test('a near-duplicate belief is not stored twice', async () => {
  const f = fixture();
  f.thoughts.push({ candidates: [], beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }], gaps: [] });
  await f.mind.run();
  f.clock.now += MINUTE;
  f.thoughts.push({ candidates: [], beliefs: [{ text: 'He goes to the gym on Mondays!', confidence: 0.7, source: 'inferred' }], gaps: [] });
  await f.mind.run();
  assert.deepEqual(f.store.beliefs().map(b => b.text), ['He goes to the gym on Mondays.']);
});

test('what she knows is capped and shows belief ids', () => {
  const f = fixture();
  for (let i = 0; i < 30; i++) f.store.belief({ text: `Fact number ${i} about him`, data: null, confidence: 0.5, source: 'told' });
  const lines = f.mind.known(false).split('\n');
  assert.ok(lines.length <= 21, `${lines.length} lines`);
  assert.match(lines[0], /^#\d+ /);
  assert.match(lines.at(-1), /10 more/);
});

test('memory commands never reach the thinker', () => {
  const f = fixture();
  for (const text of ['remember that my bank PIN is 1234', 'Recuerda que mi contraseña es gato', 'forget #3',
    'olvida mi dirección', 'edit memory 2: likes tea', 'please forget my address'])
    f.mind.hear(text);
  assert.deepEqual(f.thinker.triggers, []);
  assert.deepEqual(f.store.events(), []);
  f.mind.hear('I am heading to the gym now');
  assert.equal(f.thinker.triggers.length, 1);
});

test('sensitive beliefs are never stored', async () => {
  const f = fixture();
  f.thoughts.push({ candidates: [], beliefs: [
    { text: 'His bank is Santander.', confidence: 0.8, source: 'told' },
    { text: 'Su contraseña del wifi es gato.', confidence: 0.8, source: 'told' },
    { text: 'He likes rainy afternoons.', confidence: 0.8, source: 'told' }], gaps: [] });
  await f.mind.run();
  assert.deepEqual(f.store.beliefs().map(b => b.text), ['He likes rainy afternoons.']);
});

test('/mind forget removes a belief', () => {
  const f = fixture();
  const belief = f.store.belief({ text: 'He goes to the gym on Mondays.', data: null, confidence: 0.8, source: 'told' });
  assert.match(f.mind.route(`/mind forget ${belief.id}`).text, /Forgot belief #\d+/);
  assert.deepEqual(f.store.beliefs(), []);
  assert.match(f.mind.route(`/mind forget #${belief.id}`).text, /not found/i);
});

test('an active project goal surfaces once, then novelty keeps it from repeating', async () => {
  const f = fixture();
  // The urge sees time move on between adding the goal and picking, as it does on a real clock.
  let tick = 0;
  f.urge.now = () => f.clock.now + (tick += 10);
  f.mind.continuity = () => [{ id: 7, type: 'goal', status: 'active', text: 'Ship the Stella mind', next_step: 'write tests' }];
  assert.equal(await f.mind.run(), true);
  f.clock.now += MINUTE;
  f.mind.continuity = () => [{ id: 7, type: 'goal', status: 'active', text: 'Ship the Stella mind', next_step: 'write docs' }];
  assert.equal(await f.mind.run(), false);
  assert.equal(f.notifications.length, 1);
});

test('/mind restore says only the mind topic came back', async () => {
  const f = fixture();
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  const topic = f.store.topics()[0];
  await f.mind.respond('forget that', f.notifications[0].opts.replyTo);
  const text = f.mind.route(`/mind restore ${topic.id}`).text;
  assert.match(text, /mind/i);
  assert.match(text, /stays dismissed/i);
});

// --- Slice 2a: moments, sessions and persisted absence ---

// Captures what each compose was asked to word.
function composeSpy() {
  const candidates = [];
  let n = 0;
  const codex = async request => {
    candidates.push(JSON.parse(request.messages[1].content).candidate);
    return JSON.stringify({ speak: true, message: LINES[n++ % LINES.length] });
  };
  return { candidates, codex };
}
const momentsIn = urge => urge.current().filter(c => c.source === 'moment').map(c => c.data.moment);

test('back after 2 h away: she asks, without any thought', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  f.mind.observeIdle(400);
  f.clock.now += 2 * HOUR;
  f.mind.observeIdle(2);
  assert.equal(await f.mind.run(), true);
  assert.equal(f.notifications.length, 1);
  assert.equal(spy.candidates.length, 1);
  assert.equal(spy.candidates[0].kind, 'question');
  const facts = JSON.parse(spy.candidates[0].content);
  assert.ok(Math.abs(facts.awayMs - 2 * HOUR) <= 10 * MINUTE, String(facts.awayMs));
});

test('restart during an absence still produces the return moment', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stella-mind-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
  const file = path.join(dir, 'mind.sqlite');
  const a = fixture({ file, start: TEN_AM });
  a.mind.observeIdle(400);
  a.mind.close(); a.store.close();
  const b = fixture({ file, start: TEN_AM + 2 * HOUR, canRun: () => false });
  try {
    b.mind.observeIdle(2);
    await b.mind.run();
    const moments = momentsIn(b.urge);
    assert.equal(moments.length, 1);
    assert.ok(['return', 'long-return'].includes(moments[0].type), moments[0].type);
    assert.ok(Math.abs(moments[0].facts.awayMs - 2 * HOUR) <= 10 * MINUTE, String(moments[0].facts.awayMs));
    assert.equal(b.store.getState('awaySince'), null);
  } finally { b.mind.close(); b.store.close(); }
});

test('surfacing from a 45-minute episode asks how it was, never during it', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren',
    title: 'Frieren - Episode 12 - Watch on Crunchyroll - Mozilla Firefox' });
  f.clock.now += 30 * MINUTE;
  assert.equal(await f.mind.run(), false);
  assert.equal(f.notifications.length, 0);
  assert.equal(spy.candidates.length, 0, 'no line about Frieren is even composed');
  assert.ok(momentsIn(f.urge).some(m => m.facts.subject === 'Frieren'), 'the Frieren candidate stays in the urge');
  f.clock.now += 15 * MINUTE;
  f.mind.observe('activity', { app: 'code', category: 'coding', subject: 'Stella', title: 'mind.js - Stella - Visual Studio Code' });
  assert.equal(await f.mind.run(), true);
  const facts = JSON.parse(spy.candidates.at(-1).content);
  assert.equal(facts.subject, 'Frieren');
  assert.equal(facts.durationMs, 45 * MINUTE);
  const sessions = f.store.events({ kind: 'session' }).map(e => e.data);
  assert.deepEqual(sessions.map(s => [s.subject, s.durationMs]), [['Frieren', 45 * MINUTE]]);
});

test('old events without subjects do not cause a burst', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  for (let i = 0; i < 20; i++) f.store.record('activity', { app: 'code', category: 'coding' });
  // Three new shows, 11 minutes each: the first becomes a moment, the hourly limit holds back the others.
  for (const subject of ['Blender', 'Frieren', 'Dandadan']) {
    f.mind.observe('activity', { app: 'app', category: 'video', subject });
    for (let i = 0; i < 11; i++) { f.clock.now += MINUTE; await f.mind.run(); }
  }
  const admitted = f.store.topics().filter(t => t.key.startsWith('moment:new-subject:'));
  assert.ok(admitted.length <= 1, admitted.map(t => t.key).join());
  assert.equal(admitted.length, 1);
  assert.equal(f.store.getState('lastNewSubjectAt'), TEN_AM + 10 * MINUTE);
});

test('several moments at once: only the strongest becomes a candidate', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  // He already came back once this morning, so this is an ordinary return (0.75), not the first of the day.
  f.store.setState('lastReturnAt', TEN_AM - HOUR);
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  await f.mind.run();
  // Idle during a video is not an absence, so he steps away by locking the PC mid-episode.
  f.clock.now += 40 * MINUTE;
  f.mind.observeSession('lock-screen');
  f.clock.now += 2 * HOUR;
  f.mind.observeSession('unlock-screen');
  await f.mind.run();
  const moments = momentsIn(f.urge);
  assert.deepEqual(moments.map(m => [m.type, m.value]), [['return', 0.75]]);
  assert.equal(f.store.topics().filter(t => t.key.startsWith('moment:surfaced:')).length, 0);
  assert.equal(f.store.getState('lastReturnAt'), f.clock.now);
});

test('subject change, not only category change, triggers the thinker', () => {
  const f = fixture();
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  f.thinker.triggers.length = 0;
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Dandadan' });
  assert.deepEqual(f.thinker.triggers.map(([reason]) => reason), ['activity']);
  assert.equal(f.thinker.triggers[0][1].subject, 'Dandadan');
});

test('idle while watching a video is not an absence; surfacing still asks how it was', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  for (let i = 1; i <= 8; i++) { f.clock.now += 5 * MINUTE; f.mind.observeIdle(i * 300); }
  f.mind.observeIdle(2);
  assert.deepEqual(f.store.events({ kind: 'presence' }), []);
  assert.equal(f.store.getState('awaySince'), null);
  await f.mind.run();
  assert.ok(!spy.candidates.some(c => 'awayMs' in JSON.parse(c.content)), 'no return moment');
  f.mind.observe('activity', { app: 'code', category: 'coding', subject: 'Blender' });
  assert.equal(await f.mind.run(), true);
  const facts = JSON.parse(spy.candidates.at(-1).content);
  assert.equal(facts.subject, 'Frieren');
  assert.equal(facts.durationMs, 40 * MINUTE);
});

test('fullscreen idle is not an absence either', () => {
  const f = fixture();
  f.mind.isFullscreen = () => true;
  f.mind.observeIdle(400);
  f.mind.observeIdle(2);
  assert.deepEqual(f.store.events({ kind: 'presence' }), []);
});

test('two 2-hour absences on the same day both get a spoken return question', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  // Both are ordinary returns (same moment type), so only a per-occurrence key gives the second fresh novelty.
  f.store.setState('lastReturnAt', TEN_AM - HOUR);
  for (let i = 0; i < 2; i++) {
    f.mind.observeIdle(400);
    f.clock.now += 2 * HOUR;
    f.mind.observeIdle(2);
    assert.equal(await f.mind.run(), true, `return ${i + 1}`);
    f.clock.now += MINUTE;
  }
  assert.equal(f.notifications.length, 2);
  assert.ok(spy.candidates.every(c => 'awayMs' in JSON.parse(c.content)));
});

// --- Slice 2a: gaps, answers, corrections, priorities and backoff ---

const gapThought = (question, value = 0.9, subject = null) => ({ candidates: [], beliefs: [], gaps: [{ question, subject, value }] });
const DAY_MS = 24 * HOUR;
const returnAfter = (f, awayMs) => { f.mind.observeIdle(400); f.clock.now += awayMs; f.mind.observeIdle(2); };

test('a gap is asked once, answered, and becomes a told absence event', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  const [gap] = f.store.gaps();
  assert.equal(gap.status, 'asked');
  assert.equal(gap.askedCount, 1);
  const { replyTo } = f.notifications[0].opts;
  assert.equal(await f.mind.respond('I was at the gym, legs are dead', replyTo), null);
  assert.equal(f.store.gaps()[0].status, 'answered');
  const told = f.store.events({ kind: 'told' }).map(e => e.data);
  assert.deepEqual(told, [{ text: 'I was at the gym, legs are dead', about: 'absence', subject: null,
    from: TEN_AM - 400_000, to: TEN_AM + 2 * HOUR }]);
  const answer = f.thinker.triggers.find(([reason]) => reason === 'answer');
  assert.ok(answer, 'the thinker is given the answer');
  assert.deepEqual(answer[1], { question: gap.question, answer: 'I was at the gym, legs are dead', subject: null });
  // The told belief from the next thought is linked to that return, so a later return can build on it.
  f.clock.now += MINUTE;
  f.thoughts.push({ candidates: [], beliefs: [{ text: 'Goes to the gym after class', confidence: 0.8, source: 'told' }], gaps: [] });
  await f.mind.run();
  const belief = f.store.beliefs().find(b => b.text === 'Goes to the gym after class');
  assert.deepEqual(belief.data, { about: 'absence', subject: null, at: TEN_AM + 2 * HOUR });
  // Answered: never asked again.
  assert.equal(f.store.gaps({ status: 'open' }).length, 0);
});

test('ignored twice drops the gap', async () => {
  const f = fixture({ urge: { threshold: 0.1 } });
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  assert.equal(await f.mind.run(), true);
  const id = f.store.gaps()[0].id;
  assert.equal(f.store.gaps()[0].status, 'asked');
  f.clock.now += 10 * MINUTE;
  await f.mind.run();
  assert.equal(f.store.gaps()[0].status, 'open', 'the first ignore puts it back');
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  assert.equal(await f.mind.run(), true, 'asked again');
  assert.equal(f.store.gaps()[0].askedCount, 2);
  f.clock.now += 10 * MINUTE;
  await f.mind.run();
  assert.equal(f.store.gaps()[0].status, 'dropped');
  f.clock.now += MINUTE;
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  assert.equal(await f.mind.run(), false);
  assert.equal(f.notifications.length, 2, 'never offered again');
  assert.ok(!f.urge.current().some(c => c.data?.gapId === id));
});

test('"eso no es cierto" forgets the beliefs her line used', async () => {
  const spy = composeSpy();
  const weekLater = TEN_AM + 7 * DAY_MS;
  const f = fixture({ codex: spy.codex, cfg: { lang: 'es' }, start: weekLater - 2 * HOUR });
  // Told after last week's return at this hour; the other belief has no time and must not be used.
  const gym = f.store.belief({ text: 'Goes to the gym after class', data: { about: 'absence', subject: 'gym', at: TEN_AM },
    confidence: 0.8, source: 'told' });
  const tea = f.store.belief({ text: 'Likes green tea', data: null, confidence: 0.9, source: 'told' });
  f.store.setState('lastReturnAt', weekLater - 3 * HOUR);
  returnAfter(f, 2 * HOUR);
  assert.equal(f.clock.now, weekLater);
  assert.equal(await f.mind.run(), true);
  assert.deepEqual(spy.candidates[0].known, ['Goes to the gym after class']);
  const { replyTo } = f.notifications[0].opts;
  const reply = await f.mind.respond('eso no es cierto', replyTo);
  assert.equal(reply.handled, true);
  assert.equal(reply.text, 'Entendido, me equivoqué.');
  assert.deepEqual(f.store.beliefs().map(b => b.id), [tea.id]);
  assert.ok(!f.store.beliefs().some(b => b.id === gym.id));
  // Every correction trigger says what was asked and about what.
  assert.deepEqual(f.thinker.triggers.find(([reason]) => reason === 'answer')[1],
    { correction: 'eso no es cierto', question: f.store.gaps()[0].question, subject: null });
});

test('own interests are capped to 1 in 5 lines', async () => {
  // Lines that never look alike, so no compose is declined as a repeat.
  const NOUNS = ['amber', 'birch', 'cobalt', 'dune', 'ember', 'fjord', 'grove', 'harbor', 'iris', 'jade', 'kelp', 'lotus', 'mesa', 'nectar', 'opal'];
  const spy = { candidates: [] };
  spy.codex = async request => {
    spy.candidates.push(JSON.parse(request.messages[1].content).candidate);
    return JSON.stringify({ speak: true, message: `Musing about ${NOUNS[spy.candidates.length - 1]}.` });
  };
  const f = fixture({ codex: spy.codex, start: TEN_AM, urge: { threshold: 0.5 } });
  const own = [];
  for (let i = 0; i < 14; i++) {
    // A fresh interest every round (pull 0.6, enough on its own here) and an owner moment every other round.
    f.interests.rows.push({ id: i + 1, focus: `curiosity number ${i}`, question: `What about curiosity ${i}?`, status: 'curious', mentions: 0 });
    if (i % 2 === 1) returnAfter(f, 30 * MINUTE);
    const before = spy.candidates.length;
    if (await f.mind.run()) {
      own.push(spy.candidates.at(-1).kind === 'share');
      // He answers her return questions, so the next line need not wait out the reply window.
      if (f.mind.lastRaised?.moment) await f.mind.respond('I was out for a walk in the park', f.mind.lastRaised.replyTo);
    } else assert.equal(spy.candidates.length, before, 'a skipped interest is not composed');
    f.clock.now += 2 * MINUTE;
  }
  assert.ok(own.filter(Boolean).length >= 2, `interest lines: ${own.join()}`);
  for (let i = 0; i + 5 <= own.length; i++) {
    assert.ok(own.slice(i, i + 5).filter(Boolean).length <= 1, `window at ${i}: ${own.join()}`);
  }
  const persisted = f.store.getState('lastLines');
  assert.ok(Array.isArray(persisted) && persisted.length === 5);
  assert.deepEqual(persisted.map(l => l.own), own.slice(-5));
});

test('compose failure backs off 3 min then 6 min, and resets on success', async () => {
  let calls = 0, up = false;
  const f = fixture({ codex: async () => {
    calls++;
    if (!up) throw Error('codex down');
    return JSON.stringify({ speak: true, message: 'The lantern stalls open at dusk.' });
  } });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), false);
  assert.equal(calls, 1);
  const topicId = f.store.topics()[0].id;
  assert.deepEqual(f.mind.failBackoff.get(topicId), { until: f.clock.now + 3 * MINUTE, ms: 3 * MINUTE });
  f.clock.now += 3 * MINUTE - 1;
  assert.equal(await f.mind.run(), false);
  assert.equal(calls, 1, 'skipped while backed off');
  assert.equal(f.urge.current().length, 1, 'the candidate stays in the urge');
  f.clock.now += 1;
  assert.equal(await f.mind.run(), false);
  assert.equal(calls, 2);
  assert.equal(f.mind.failBackoff.get(topicId).ms, 6 * MINUTE);
  f.clock.now += 6 * MINUTE - 1;
  assert.equal(await f.mind.run(), false);
  assert.equal(calls, 2);
  f.clock.now += 1;
  up = true;
  assert.equal(await f.mind.run(), true);
  assert.equal(calls, 3);
  assert.equal(f.mind.failBackoff.has(topicId), false);
});

test('compose failure backoff doubles up to 30 minutes', async () => {
  const f = fixture({ codex: async () => { throw Error('codex down'); }, urge: { threshold: 0.01, halfLifeMs: 1e12 } });
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  const seen = [];
  for (let i = 0; i < 6; i++) {
    await f.mind.run();
    const entry = f.mind.failBackoff.get(f.store.topics()[0].id);
    seen.push(entry.ms / MINUTE);
    f.clock.now = entry.until;
  }
  assert.deepEqual(seen, [3, 6, 12, 24, 30, 30]);
});

test('an open inquiry with next_step wait is fed', async () => {
  const f = fixture({ canRun: () => false });
  f.journal.conversationCandidates = () => [
    { id: 4, status: 'open', next_step: 'wait', question: 'Which renderer does the Stella overlay use?', subject: 'Stella overlay', evidence_revision: 1 },
    { id: 5, status: 'dismissed', next_step: 'ask_later', question: 'Old question?', subject: 'old' }];
  await f.mind.run();
  const fed = f.urge.current().filter(c => c.source === 'inquiry');
  assert.deepEqual(fed.map(c => c.data.inquiryId), [4]);
  assert.equal(fed[0].content, 'Which renderer does the Stella overlay use?');
});

test('"olvídate de eso" replying to her line dismisses the topic and drops its gap', async () => {
  const f = fixture({ cfg: { lang: 'es' }, start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  const topic = f.store.topics()[0];
  const { replyTo } = f.notifications[0].opts;
  const reply = await f.mind.respond('olvídate de eso', replyTo);
  assert.equal(reply.handled, true);
  assert.equal(reply.text, 'Entendido. No vuelvo a sacar ese tema.');
  assert.ok(f.store.topics({ includeSuppressed: true }).find(t => t.id === topic.id).suppressed);
  assert.deepEqual(f.store.topics(), []);
  assert.equal(f.store.gaps()[0].status, 'dropped');
  assert.deepEqual(f.store.events({ kind: 'talk' }).filter(e => e.data.reaction).map(e => e.data.reaction), ['dismissed']);
});

test('"not now" keeps the gap open with no penalty', async () => {
  const f = fixture();
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  await f.mind.run();
  await f.mind.respond('not now', f.notifications[0].opts.replyTo);
  assert.equal(f.store.gaps()[0].status, 'open');
});

test('a thinker candidate about her own interest gets the interest value', async () => {
  const f = fixture({ canRun: () => false, interestRows: [{ id: 1, focus: 'night market', question: 'What would it sell?', status: 'curious', mentions: 0 }] });
  await f.mind.run();
  f.thoughts.push(thought(share('night market', 0.9), share('his chess games', 0.9)));
  await f.mind.run();
  const byLabel = Object.fromEntries(f.urge.current().map(c => [f.mind.topicById(c.topicId).label, c]));
  assert.equal(byLabel['his chess games'].value, 0.9);
  const own = f.urge.current().filter(c => c.source === 'thinker' && c.value === 0.3);
  assert.equal(own.length, 1);
  assert.equal(own[0].data.own, true);
});

test('/mind reset clears absence and session state', () => {
  const f = fixture({ start: TEN_AM });
  f.mind.observeSession('lock-screen');
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  assert.equal(f.mind.away, true);
  assert.notEqual(f.mind.sessions.current(), null);
  f.mind.route('/mind reset');
  assert.equal(f.mind.away, false);
  assert.equal(f.mind.awaySince, null);
  assert.equal(f.mind.lastSubject, null);
  assert.equal(f.mind.lastNewSubjectAt, null);
  assert.equal(f.mind.sessions.current(), null);
  assert.deepEqual(f.mind.lastLines, []);
});

test('"later" undoes the ask, so one later ignore does not drop the gap', async () => {
  const f = fixture({ urge: { threshold: 0.1 } });
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  assert.equal(await f.mind.run(), true);
  assert.equal(f.store.gaps()[0].askedCount, 1);
  await f.mind.respond('not now', f.notifications[0].opts.replyTo);
  assert.deepEqual([f.store.gaps()[0].status, f.store.gaps()[0].askedCount], ['open', 0]);
  f.clock.now += BUSY_PAUSE * MINUTE;
  f.thoughts.push(gapThought('What game is he playing tonight?'));
  assert.equal(await f.mind.run(), true, 'asked again');
  f.clock.now += 10 * MINUTE;
  await f.mind.run();
  const [gap] = f.store.gaps();
  assert.equal(gap.status, 'open');
  assert.equal(gap.askedCount, 1);
});

test('an ignored moment gap older than a day is dropped', async () => {
  const f = fixture({ start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  const thinkerGap = f.store.gap({ question: 'What game is he playing?', value: 0.5, source: 'thinker' });
  // Ignored: back to open, but its moment has passed and it is never asked again.
  f.clock.now += 10 * MINUTE;
  await f.mind.run();
  const [moment] = f.store.gaps().filter(g => g.source === 'moment');
  assert.equal(moment.status, 'open');
  f.clock.now += DAY_MS - 10 * MINUTE - 1;
  await f.mind.run();
  assert.equal(f.store.gaps().find(g => g.id === moment.id).status, 'open', 'not yet a day old');
  f.clock.now += 2;
  await f.mind.run();
  assert.equal(f.store.gaps().find(g => g.id === moment.id).status, 'dropped');
  assert.equal(f.store.gaps().find(g => g.id === thinkerGap.id).status, 'open', 'thinker gaps are kept');
});

test('knowledge stays within 1500 bytes and trims beliefs first', () => {
  const f = fixture();
  for (let i = 0; i < 60; i++) {
    f.store.belief({ text: `Belief number ${i}: the owner spends long evenings refining small details of his desktop companion project.`,
      data: null, confidence: 0.5 + (i % 10) / 100, source: i % 2 ? 'told' : 'inferred' });
  }
  for (let i = 0; i < 5; i++) f.store.gap({ question: `What does he want to try next with idea ${i}?`, value: 0.5, source: 'thinker' });
  // Moment gaps already travel with their moment's candidate; they are never shared with chat.
  f.store.gap({ question: 'Where were you all morning?', value: 0.75, source: 'moment', key: 'return@1' });
  const k = f.mind.knowledge();
  assert.ok(Buffer.byteLength(JSON.stringify(k)) <= 1500, 'within the cap');
  assert.equal(k.gaps.questions.length, 5, 'gaps are kept while beliefs can still be trimmed');
  assert.ok(!k.gaps.questions.includes('Where were you all morning?'), 'no moment gaps');
  assert.equal(k.gaps.note, 'ask at most one, and only if it fits the conversation');
  assert.ok(k.beliefs.length > 0 && k.beliefs.length < 15, 'beliefs trimmed below 15');
  assert.ok(k.beliefs.every(b => b.how === 'told' || b.how === 'inferred'));
});

test('knowledge is null with recall off', () => {
  const f = fixture({ cfg: { privacy: { memoryEnabled: true, memoryRecall: false } } });
  f.store.belief({ text: 'He likes anime.', data: null, confidence: 0.9, source: 'told' });
  f.mind.observe('activity', { app: 'chrome', category: 'video', subject: 'Frieren' });
  assert.equal(f.mind.knowledge(), null);
});

test('knowledge marks suppressed labels as avoid', () => {
  const f = fixture();
  f.store.belief({ text: 'He likes anime.', data: null, confidence: 0.9, source: 'told' });
  const topic = f.store.topic({ key: 'share:night market', kind: 'share', label: 'night market' });
  f.store.suppress(topic.id, null);
  f.store.topic({ key: 'share:lanterns', kind: 'share', label: 'lanterns' });
  f.mind.observe('activity', { app: 'chrome', category: 'video', subject: 'Frieren' });
  f.clock.now += 25 * MINUTE;
  const k = f.mind.knowledge();
  assert.deepEqual(k.avoid, { note: 'never bring these up', labels: ['night market'] });
  assert.deepEqual(k.now, { subject: 'Frieren', category: 'video', sinceMin: 25 });
  assert.deepEqual(k.beliefs, [{ text: 'He likes anime.', how: 'told' }]);
});

// --- Final review fixes ---

test('I1: a second ready line waits while his answer to her question can still arrive', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  const first = f.notifications[0].opts.replyTo;
  const [gap] = f.store.gaps();
  f.clock.now += 50_000;
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  assert.equal(await f.mind.run(), false, 'no second line inside the reply window');
  assert.equal(f.notifications.length, 1);
  f.clock.now += 3 * MINUTE - 50_000;
  assert.equal(await f.mind.respond('I was out at the gym with friends', first), null);
  assert.equal(f.store.getGap(gap.id).status, 'answered');
  const told = f.store.events({ kind: 'told' }).map(e => e.data);
  assert.equal(told.length, 1);
  assert.equal(told[0].text, 'I was out at the gym with friends');
  assert.equal(told[0].about, 'absence');
});

test('I2: a paraphrase of her interest (label or question) is her own interest; an owner topic is not', async () => {
  const vectors = {
    'night market': [1, 0, 0, 0],
    'What would a night market for robots sell?': [0, 1, 0, 0],
    // cosine 0.82 with the interest label
    'the lantern stalls at the night market': [0.82, 0, Math.sqrt(1 - 0.82 ** 2), 0],
    // cosine 0.8 with the interest question, 0 with its label
    'what robots would buy at a market': [0, 0.8, 0.6, 0],
    // cosine 0.35 with the interest label
    'his chess games': [0.35, 0, 0, Math.sqrt(1 - 0.35 ** 2)],
  };
  const f = fixture({ vectors, canRun: () => false,
    interestRows: [{ id: 1, focus: 'night market', question: 'What would a night market for robots sell?', status: 'curious', mentions: 0 }] });
  await f.mind.run();
  f.thoughts.push(thought(share('the lantern stalls at the night market', 0.9), share('what robots would buy at a market', 0.9),
    share('his chess games', 0.9)));
  await f.mind.run();
  const byLabel = Object.fromEntries(f.urge.current().map(c => [f.mind.topicById(c.topicId).label, c]));
  assert.equal(byLabel['the lantern stalls at the night market'].value, 0.3);
  assert.equal(byLabel['the lantern stalls at the night market'].data.own, true);
  assert.equal(byLabel['what robots would buy at a market'].value, 0.3);
  assert.equal(byLabel['what robots would buy at a market'].data.own, true);
  assert.equal(byLabel['his chess games'].value, 0.9);
  assert.notEqual(byLabel['his chess games'].data?.own, true);
});

const { describeActivity } = require('../src/main/mind-activity');
const activity = (f, app, title, options) => f.mind.observe('activity', { app, ...describeActivity(app, title, options) });
const newSubjectTopics = f => f.store.topics({ includeSuppressed: true }).filter(t => t.key.startsWith('moment:new-subject:'));

test('I3: an hour of Gmail, Reddit and ChatGPT asks no new-subject question', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  const windows = [['chrome.exe', 'Inbox (3) - me@example.com - Gmail - Google Chrome'],
    ['chrome.exe', 'why is my build failing : r/node - Reddit - Google Chrome'], ['chatgpt.exe', 'ChatGPT'],
    ['chrome.exe', 'Recipes for dinner : r/Cooking - Reddit - Google Chrome']];
  for (const [app, title] of windows) {
    activity(f, app, title);
    for (let i = 0; i < 15; i++) { f.clock.now += MINUTE; await f.mind.run(); }
  }
  assert.deepEqual(newSubjectTopics(f), []);
  assert.ok(!f.urge.current().some(c => c.data?.moment?.type === 'new-subject'));
});

test('I3: 12 minutes on a new anime asks exactly one new-subject question, only after 10 minutes', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  activity(f, 'firefox.exe', 'Dandadan - Episode 3 - Watch on Crunchyroll - Mozilla Firefox');
  for (let i = 1; i <= 12; i++) {
    f.clock.now += MINUTE;
    await f.mind.run();
    if (i < 10) assert.deepEqual(newSubjectTopics(f), [], `not yet at ${i} min`);
  }
  assert.deepEqual(newSubjectTopics(f).map(t => t.key), ['moment:new-subject:Dandadan']);
  assert.equal(f.urge.current().filter(c => c.data?.moment?.type === 'new-subject').length, 1);
});

test('I4: a 40-minute game in Gaming mode, then VS Code, asks how it was', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  let gaming = true;
  f.mind.isGaming = () => gaming;
  activity(f, 'eldenring.exe', 'ELDEN RING™', { gaming: true });
  // No input while playing with a controller is not an absence.
  for (let i = 1; i <= 8; i++) { f.clock.now += 5 * MINUTE; f.mind.observeIdle(i * 300); }
  assert.deepEqual(f.store.events({ kind: 'presence' }), []);
  gaming = false;
  activity(f, 'Code.exe', 'mind.js - Stella - Visual Studio Code');
  f.mind.observeIdle(2);
  assert.equal(await f.mind.run(), true);
  assert.equal(spy.candidates.at(-1).topic, 'How was ELDEN RING™?');
});

test('I4: idle during Gaming mode is not away', () => {
  const f = fixture({ start: TEN_AM });
  f.mind.isGaming = () => true;
  f.mind.observeIdle(400);
  f.clock.now += HOUR;
  f.mind.observeIdle(3600);
  f.mind.observeIdle(2);
  assert.deepEqual(f.store.events({ kind: 'presence' }), []);
  assert.equal(f.mind.away, false);
});

test('I5: 2 hours idle with a windowed video in front is an absence from the idle start', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  f.clock.now += 24 * MINUTE;
  f.mind.observeIdle(0);
  const idleStart = f.clock.now;
  // Polled every 15 minutes while he is gone and the tab stays in front.
  for (let i = 1; i <= 8; i++) { f.clock.now = idleStart + i * 15 * MINUTE; f.mind.observeIdle((f.clock.now - idleStart) / 1000); }
  assert.equal(f.mind.away, true);
  assert.equal(f.mind.awaySince, idleStart);
  f.clock.now += 15_000;
  f.mind.observeIdle(2);
  assert.equal(await f.mind.run(), true);
  const facts = JSON.parse(spy.candidates.at(-1).content);
  assert.equal(facts.awayMs, 2 * HOUR + 15_000);
  const sessions = f.store.events({ kind: 'session' }).map(e => e.data);
  assert.deepEqual(sessions.map(s => [s.subject, s.durationMs]), [['Frieren', 24 * MINUTE]]);
});

test('I5: 60 minutes idle during a windowed video is still not away; fullscreen and Gaming mode are uncapped', () => {
  for (const setup of [() => {}, f => { f.mind.isFullscreen = () => true; }, f => { f.mind.isGaming = () => true; }]) {
    const f = fixture({ start: TEN_AM });
    setup(f);
    f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
    const limit = f.mind.isFullscreen() || f.mind.isGaming() ? 8 * 60 : 60;
    for (let m = 5; m <= limit; m += 5) { f.clock.now = TEN_AM + m * MINUTE; f.mind.observeIdle(m * 60); }
    assert.equal(f.mind.away, false);
    assert.deepEqual(f.store.events({ kind: 'presence' }), []);
  }
});

test('I6: "fui al médico" stores no told event and no told belief', async () => {
  const f = fixture({ cfg: { lang: 'es' }, start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  await f.mind.respond('fui al médico', f.notifications[0].opts.replyTo);
  f.clock.now += MINUTE;
  f.thoughts.push({ candidates: [], beliefs: [{ text: 'He went to the doctor this morning', confidence: 0.8, source: 'told' },
    { text: 'Tiene cita con el dentista los jueves', confidence: 0.8, source: 'told' },
    { text: 'Va a terapia los lunes', confidence: 0.8, source: 'told' }], gaps: [] });
  await f.mind.run();
  assert.deepEqual(f.store.events({ kind: 'told' }), []);
  assert.deepEqual(f.store.beliefs(), []);
});

test('I6: a sensitive subject gets no moment, no gap, and is not shared with chat', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  activity(f, 'chrome.exe', 'Medical results portal - Google Chrome');
  assert.equal(f.mind.knowledge().now.subject, null);
  // A video about a health subject: no new-subject moment while on it, no surfaced moment after it.
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Hospital visit vlog' });
  for (let i = 0; i < 25; i++) { f.clock.now += MINUTE; await f.mind.run(); }
  assert.equal(f.mind.knowledge().now.subject, null);
  assert.equal(f.mind.knowledge().now.category, 'video');
  activity(f, 'Code.exe', 'mind.js - Stella - Visual Studio Code');
  f.thoughts.push(gapThought('How did the therapy session go?'), gapThought('What did the clinic say?', 0.9, 'Hospital visit'));
  await f.mind.run(); f.clock.now += 2 * MINUTE; await f.mind.run();
  assert.deepEqual(f.store.topics({ includeSuppressed: true }).filter(t => /Medical|Hospital/.test(t.label) || t.key.startsWith('moment:surfaced')
    || t.key.startsWith('moment:new-subject')), []);
  // Only the Stella working moment may have a gap; nothing about the health subjects or questions.
  assert.deepEqual(f.store.gaps().filter(g => g.source === 'thinker' || /Medical|Hospital/.test(g.subject ?? '')), []);
});

test('I7: "eso no es cierto, fui a clase" forgets the gym belief and answers the gap with the rest', async () => {
  const spy = composeSpy();
  const weekLater = TEN_AM + 7 * DAY_MS;
  const f = fixture({ codex: spy.codex, cfg: { lang: 'es' }, start: weekLater - 2 * HOUR });
  const gym = f.store.belief({ text: 'Goes to the gym after class', data: { about: 'absence', subject: 'gym', at: TEN_AM },
    confidence: 0.8, source: 'told' });
  f.store.setState('lastReturnAt', weekLater - 3 * HOUR);
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  assert.deepEqual(spy.candidates[0].known, ['Goes to the gym after class']);
  const [gap] = f.store.gaps();
  await f.mind.respond('eso no es cierto, fui a clase', f.notifications[0].opts.replyTo);
  assert.ok(!f.store.beliefs().some(b => b.id === gym.id), 'the gym belief is forgotten');
  assert.equal(f.store.getGap(gap.id).status, 'answered');
  const told = f.store.events({ kind: 'told' }).map(e => e.data);
  assert.equal(told.length, 1);
  assert.equal(told[0].text, 'fui a clase');
  assert.equal(told[0].about, 'absence');
  const answer = f.thinker.triggers.filter(([reason]) => reason === 'answer').at(-1)[1];
  assert.equal(answer.answer, 'fui a clase');
  assert.equal(answer.question, gap.question);
  assert.equal(answer.correction, 'eso no es cierto, fui a clase');
  assert.ok('subject' in answer);
});

test('I8: a shutdown overnight ends in a long return on the first input after startup', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stella-mind-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
  const file = path.join(dir, 'mind.sqlite');
  const night = new Date(2026, 11, 3, 23, 0, 0).getTime();
  const morning = new Date(2026, 11, 4, 8, 0, 0).getTime();
  const a = fixture({ file, start: night });
  a.store.setState('lastReturnAt', night - HOUR);
  a.mind.observeIdle(10);
  a.mind.close(); a.store.close();
  const b = fixture({ file, start: morning, canRun: () => false });
  try {
    assert.equal(b.mind.away, true);
    b.mind.observeIdle(2);
    await b.mind.run();
    const moments = momentsIn(b.urge);
    assert.deepEqual(moments.map(m => m.type), ['long-return']);
    assert.equal(moments[0].facts.awayMs, morning - night);
    assert.equal(b.store.getState('awaySince'), null);
  } finally { b.mind.close(); b.store.close(); }
});

test('minor 1: moment topics are left out of what is on her mind', async () => {
  const f = fixture({ start: TEN_AM, canRun: () => false });
  returnAfter(f, 2 * HOUR);
  f.thoughts.push(thought(share('lantern festival', 0.9)));
  await f.mind.run();
  assert.ok(f.store.topics().some(t => t.key.startsWith('moment:')), 'the moment topic exists');
  const text = f.mind.route("what's on your mind?").text;
  assert.match(text, /lantern festival/);
  assert.doesNotMatch(text, /Where was he|How has he been/);
});

test('minor 2: a moment gets its gap only when its line is spoken', async () => {
  let allowed = false;
  const f = fixture({ start: TEN_AM, canRun: () => allowed });
  returnAfter(f, 2 * HOUR);
  await f.mind.run();
  assert.equal(momentsIn(f.urge).length, 1);
  assert.deepEqual(f.store.gaps(), [], 'no gap while the moment waits');
  allowed = true;
  assert.equal(await f.mind.run(), true);
  const gaps = f.store.gaps();
  assert.equal(gaps.length, 1);
  assert.deepEqual([gaps[0].source, gaps[0].status, gaps[0].askedCount], ['moment', 'asked', 1]);
  assert.equal(f.mind.lastRaised.gapId, gaps[0].id);
});

test('minor 3: one structured told event per answer, with the session for a surfaced moment', async () => {
  const f = fixture({ start: TEN_AM });
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  f.clock.now += 45 * MINUTE;
  f.mind.observe('activity', { app: 'code', category: 'coding', subject: 'Blender' });
  assert.equal(await f.mind.run(), true);
  await f.mind.respond('It was great, the ending made me cry', f.notifications[0].opts.replyTo);
  f.clock.now += MINUTE;
  f.thoughts.push({ candidates: [], beliefs: [{ text: 'He loves Frieren', confidence: 0.9, source: 'told' },
    { text: 'Sad endings move him', confidence: 0.7, source: 'told' }], gaps: [] });
  await f.mind.run();
  assert.equal(f.store.beliefs().length, 2);
  const told = f.store.events({ kind: 'told' }).map(e => e.data);
  assert.deepEqual(told, [{ text: 'It was great, the ending made me cry', about: 'session', subject: 'Frieren',
    from: null, to: null, start: TEN_AM, end: TEN_AM + 45 * MINUTE, category: 'video' }]);
});

test('minor 4: moment facts for the composer carry local time and minutes, never raw epochs', async () => {
  const spy = composeSpy();
  const f = fixture({ codex: spy.codex, start: TEN_AM });
  returnAfter(f, 2 * HOUR);
  assert.equal(await f.mind.run(), true);
  const facts = JSON.parse(spy.candidates[0].content);
  assert.equal(facts.localTime, 'Thursday 12:00');
  assert.equal(facts.minutesAway, Math.round((2 * HOUR + 400_000) / MINUTE));
  for (const key of ['at', 'from', 'to', 'start', 'end']) assert.ok(!(key in facts), key);
  const { replyTo } = f.notifications[0].opts;
  await f.mind.respond('I was out', replyTo);
  f.mind.observe('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  f.clock.now += 30 * MINUTE;
  f.mind.observe('activity', { app: 'code', category: 'coding', subject: 'Blender' });
  assert.equal(await f.mind.run(), true);
  const session = JSON.parse(spy.candidates.at(-1).content);
  assert.equal(session.subject, 'Frieren');
  assert.equal(session.minutes, 30);
  assert.equal(session.localTime, 'Thursday 12:30');
  for (const key of ['at', 'from', 'to', 'start', 'end']) assert.ok(!(key in session), key);
});
