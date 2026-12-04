'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MindStore } = require('../src/main/mind-store');
const { Thinker, THOUGHT_SCHEMA, SYSTEM, validate } = require('../src/main/mind-thinker');

const EMPTY = JSON.stringify({ candidates: [], beliefs: [], gaps: [] });
const make = (over = {}) => new Thinker({ store: new MindStore({ file: ':memory:' }), ready: async () => true,
  paused: () => false, chat: async () => EMPTY, ...over });

test('ten rapid triggers produce one thought, then the 60 s gap holds', async () => {
  let now = 0, calls = 0;
  const th = new Thinker({ store: new MindStore({ file: ':memory:' }), now: () => now,
    ready: async () => true, paused: () => false,
    chat: async () => { calls++; return JSON.stringify({ candidates: [], beliefs: [], gaps: [] }); } });
  for (let i = 0; i < 10; i++) th.trigger('activity', { category: i % 2 ? 'coding' : 'browsing' });
  await th.step(); th.trigger('activity', { category: 'video' });
  now += 30_000; assert.equal(await th.step(), null);
  now += 31_000; await th.step();
  assert.equal(calls, 2);
});
test('paused or not ready means no model call', async () => {
  let calls = 0; const chat = async () => { calls++; return '{}'; };
  const store = new MindStore({ file: ':memory:' });
  const a = new Thinker({ store, chat, ready: async () => true, paused: () => true }); a.trigger('return');
  const b = new Thinker({ store, chat, ready: async () => false, paused: () => false }); b.trigger('return');
  assert.equal(await a.step(), null); assert.equal(await b.step(), null); assert.equal(calls, 0);
});
test('invalid model output is dropped, not thrown', async () => {
  const th = new Thinker({ store: new MindStore({ file: ':memory:' }), ready: async () => true, paused: () => false,
    chat: async () => '{"candidates":"nope"}' });
  th.trigger('return');
  assert.equal(await th.step(), null);
});
test('suppressed topic labels are sent as off-limits', async () => {
  const store = new MindStore({ file: ':memory:' });
  store.suppress(store.topic({ key: 'k', kind: 'interest', label: 'night market' }).id, null);
  let sent;
  const th = new Thinker({ store, ready: async () => true, paused: () => false,
    chat: async req => { sent = JSON.parse(req.messages.at(-1).content); return JSON.stringify({ candidates: [], beliefs: [], gaps: [] }); } });
  th.trigger('quiet'); await th.step();
  assert.deepEqual(sent.suppressed, ['night market']);
});
test('request carries the schema, the system prompt and non-suppressed topics only', async () => {
  const store = new MindStore({ file: ':memory:' });
  store.topic({ key: 'a', kind: 'interest', label: 'chess' });
  store.suppress(store.topic({ key: 'b', kind: 'interest', label: 'taxes' }).id, null);
  store.record('presence', { idleMs: 1000 });
  let req;
  const th = make({ store, chat: async r => { req = r; return EMPTY; } });
  th.trigger('return', { idle: 5 }); await th.step();
  assert.equal(req.schema, THOUGHT_SCHEMA);
  assert.equal(req.messages[0].role, 'system');
  assert.match(req.messages[0].content, /thinking privately/);
  const sent = JSON.parse(req.messages.at(-1).content);
  assert.deepEqual(sent.triggers, [{ reason: 'return', detail: { idle: 5 } }]);
  assert.deepEqual(sent.topics.map(t => t.label), ['chess']);
  assert.equal(sent.events.length, 1);
});
test('valid thought is returned and clears triggers', async () => {
  const thought = { candidates: [{ kind: 'question', topic: 'chess', content: 'How did the game go?', value: 0.7 }],
    beliefs: [{ text: 'He plays chess at night', confidence: 0.6, source: 'inferred' }], gaps: [] };
  let now = 0, calls = 0;
  const th = make({ now: () => now, chat: async () => { calls++; return JSON.stringify(thought); } });
  th.trigger('return');
  assert.deepEqual(await th.step(), thought);
  now += 120_000;
  assert.equal(await th.step(), null); assert.equal(calls, 1);
});
test('failed or invalid thoughts keep triggers for the next step; lastThoughtAt is set', async () => {
  let now = 5, mode = 'throw', calls = 0;
  const th = make({ now: () => now, chat: async () => { calls++; if (mode === 'throw') throw new Error('down'); return EMPTY; } });
  th.trigger('return');
  assert.equal(await th.step(), null);
  assert.equal(th.lastThoughtAt, 5);
  now += 61_000; mode = 'ok';
  assert.deepEqual(await th.step(), { candidates: [], beliefs: [], gaps: [] });
  assert.equal(calls, 2);
});
test('ready rejecting never throws', async () => {
  const th = make({ ready: async () => { throw new Error('x'); } });
  th.trigger('return');
  assert.equal(await th.step(), null);
});
test('strict validation rejects extra keys, bad enums, ranges, lengths and control chars', async () => {
  const c = { kind: 'ask', topic: 't', content: 'c', value: 0.5 };
  const bad = [
    { candidates: [{ ...c, kind: 'ask' }], beliefs: [], gaps: [] },
    { candidates: [{ ...c, kind: 'share', extra: 1 }], beliefs: [], gaps: [] },
    { candidates: [{ ...c, kind: 'share', value: 1.5 }], beliefs: [], gaps: [] },
    { candidates: [{ ...c, kind: 'share', topic: 'x'.repeat(81) }], beliefs: [], gaps: [] },
    { candidates: [{ ...c, kind: 'share', content: 'a\u0007b' }], beliefs: [], gaps: [] },
    { candidates: Array(4).fill({ ...c, kind: 'share' }), beliefs: [], gaps: [] },
    { candidates: [], beliefs: [{ text: 't', confidence: 2, source: 'told' }], gaps: [] },
    { candidates: [], beliefs: [{ text: 't', confidence: 0.5, source: 'guess' }], gaps: [] },
    { candidates: [], beliefs: [], gaps: [], more: 1 },
  ];
  for (const value of bad) {
    const th = make({ chat: async () => JSON.stringify(value) });
    th.trigger('return');
    assert.equal(await th.step(), null, JSON.stringify(value));
  }
});
test('only one thought runs at a time and cancel aborts the call', async () => {
  let signal, release;
  const th = make({ chat: (r, s) => { signal = s; return new Promise((_, rej) => { release = rej; s.addEventListener('abort', () => rej(new Error('aborted'))); }); } });
  th.trigger('return');
  const first = th.step();
  await new Promise(r => setImmediate(r));
  assert.equal(await th.step(), null);
  th.cancel();
  assert.equal(signal.aborted, true);
  assert.equal(await first, null);
});
test('clear drops pending triggers so nothing is thought about them', async () => {
  let calls = 0;
  const th = make({ chat: async () => { calls++; return EMPTY; } });
  th.trigger('heard', { heard: 'something said before a reset' });
  th.clear();
  assert.equal(await th.step(), null);
  assert.equal(calls, 0);
});

test('only the 40 strongest beliefs are sent, by confidence then recency', async () => {
  let now = 1000;
  const store = new MindStore({ file: ':memory:', now: () => now });
  for (let i = 0; i < 50; i++) { now += 1; store.belief({ text: `belief ${i}`, data: null, confidence: i < 10 ? 0.9 : 0.5, source: 'told' }); }
  let sent;
  const th = make({ store, chat: async req => { sent = JSON.parse(req.messages.at(-1).content); return EMPTY; } });
  th.trigger('return'); await th.step();
  assert.equal(sent.beliefs.length, 40);
  assert.deepEqual(sent.beliefs.slice(0, 2).map(b => b.text), ['belief 9', 'belief 8']);
  assert.equal(sent.beliefs[10].text, 'belief 49');
});
test('the system prompt forbids sensitive beliefs', () => {
  let req;
  const th = make({ chat: async r => { req = r; return EMPTY; } });
  th.trigger('return');
  return th.step().then(() => assert.match(req.messages[0].content,
    /Never record passwords, PINs, tokens, health, medical, financial or bank details as beliefs\./));
});
test('pausing while the model is being readied means no model call', async () => {
  let calls = 0, paused = false;
  const th = make({ paused: () => paused, ready: async () => { paused = true; return true; },
    chat: async () => { calls++; return EMPTY; } });
  th.trigger('return');
  assert.equal(await th.step(), null);
  assert.equal(calls, 0);
});

test('gaps are validated and returned', () => {
  const v = validate({ candidates: [], beliefs: [], gaps: [{ question: 'What game is he playing?', subject: '', value: 0.6 }] });
  assert.equal(v.gaps[0].question, 'What game is he playing?');
  assert.equal(v.gaps[0].subject, null);
  assert.equal(v.gaps[0].value, 0.6);
});
test('a thought without gaps is invalid', () => assert.throws(() => validate({ candidates: [], beliefs: [] })));
test('invalid gaps are rejected', () => {
  const g = { question: 'q', subject: 's', value: 0.5 };
  for (const gaps of [Array(4).fill(g), [{ ...g, question: 'x'.repeat(161) }], [{ ...g, subject: 'x'.repeat(81) }],
    [{ ...g, value: 2 }], [{ ...g, extra: 1 }], [{ ...g, question: '' }]])
    assert.throws(() => validate({ candidates: [], beliefs: [], gaps }));
});
test('prompt carries session, open gaps and project questions', async () => {
  const store = new MindStore({ file: ':memory:' });
  store.gap({ key: 'g1', question: 'What game is he playing?', subject: 'games', value: 0.5, source: 'thought' });
  let sent;
  const th = new Thinker({ store, ready: async () => true, paused: () => false,
    context: () => ({ session: { subject: 'Frieren', category: 'video', startedAt: 5 },
      inquiries: [{ question: 'Why did the build fail?', subject: 'Stella' }] }),
    chat: async req => { sent = JSON.parse(req.messages.at(-1).content); return EMPTY; } });
  th.trigger('quiet'); await th.step();
  assert.equal(sent.now.subject, 'Frieren');
  assert.equal(sent.openGaps.length, 1);
  assert.equal(sent.projectQuestions.length, 1);
});
test('prompt tolerates a context with no fields', () => {
  const th = make({ context: () => ({}) });
  const p = JSON.parse(th.prompt([['quiet']]));
  assert.deepEqual(p.openGaps, []); assert.deepEqual(p.projectQuestions, []);
});
test('system prompt puts the owner first', () => assert.match(SYSTEM, /Your first interest is the owner/));
test('moment gaps are not listed as open gaps for the thinker', () => {
  const store = new MindStore({ file: ':memory:' });
  store.gap({ question: 'What game is he playing?', subject: 'games', value: 0.5, source: 'thinker' });
  store.gap({ question: 'Where was he and how did it go?', value: 0.75, source: 'moment', key: 'moment:return:1' });
  store.gap({ question: 'Where was he and how did it go?', value: 0.75, source: 'moment', key: 'moment:return:2' });
  const th = new Thinker({ store, chat: async () => EMPTY, ready: async () => true, paused: () => false });
  assert.deepEqual(JSON.parse(th.prompt([['quiet']])).openGaps, ['What game is he playing?']);
});
test('minor 1: moment topics are left out of the thinker topic list', () => {
  const store = new MindStore({ file: ':memory:' });
  store.topic({ key: 'share:chess', kind: 'share', label: 'chess' });
  store.topic({ key: 'moment:return:2026-12-03:1', kind: 'question', label: 'Where was he and how did it go?' });
  const th = new Thinker({ store, chat: async () => EMPTY, ready: async () => true, paused: () => false });
  assert.deepEqual(JSON.parse(th.prompt([['quiet']])).topics.map(t => t.label), ['chess']);
});
