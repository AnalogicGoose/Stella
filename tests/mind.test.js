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
  f.thoughts.push({ candidates: [share('lantern festival', 0.2)], beliefs: [{ text: 'He goes to the gym on Mondays.', confidence: 0.8, source: 'told' }], gaps: [] });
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
  f.thoughts.push({ candidates: [], beliefs: [belief], gaps: [] });
  await f.mind.run();
  assert.equal(f.store.events({ kind: 'told' }).length, 1);
  f.store.forgetBelief(f.store.beliefs()[0].id);
  f.thoughts.push({ candidates: [], beliefs: [belief], gaps: [] });
  await f.mind.run();
  assert.equal(f.store.events({ kind: 'told' }).length, 1);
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
