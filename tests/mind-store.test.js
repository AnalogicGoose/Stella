'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MindStore } = require('../src/main/mind-store');

test('topics upsert by key and keep weight within bounds', () => {
  const s = new MindStore({ file: ':memory:' });
  const a = s.topic({ key: 'interest:1', kind: 'interest', label: 'night market' });
  assert.equal(s.topic({ key: 'interest:1', kind: 'interest', label: 'night market' }).id, a.id);
  assert.equal(a.weight, 1);
  assert.equal(s.adjust(a.id, 10).weight, 3);
  assert.equal(s.adjust(a.id, -10).weight, 0.05);
});

test('suppression survives reopening and restore undoes spread', t => {
  const file = path.join(t.tmpdir ?? os.tmpdir(), `mind-${process.pid}-${Date.now()}.sqlite`);
  let s = new MindStore({ file });
  const a = s.topic({ key: 'k1', kind: 'interest', label: 'night market' });
  const b = s.topic({ key: 'k2', kind: 'share', label: 'memory market' });
  s.suppress(a.id, null); s.suppress(b.id, a.id); s.close();
  s = new MindStore({ file });
  assert.deepEqual(s.topics().map(x => x.id), []);
  assert.equal(s.restore(a.id), true);
  assert.equal(s.topics().length, 2);
  s.close(); fs.rmSync(file, { force: true });
});

test('prune drops events older than 120 days', () => {
  let now = 200 * 86_400_000;
  const s = new MindStore({ file: ':memory:', now: () => now });
  s.record('presence', { state: 'return' });
  now += 121 * 86_400_000;
  s.record('presence', { state: 'away' });
  assert.equal(s.prune(), 1);
  assert.equal(s.events({}).length, 1);
});

test('a forgotten belief is not re-created from the same text', () => {
  const s = new MindStore({ file: ':memory:' });
  const b = s.belief({ text: 'Goes to the gym after class', data: {}, confidence: 0.6, source: 'told' });
  s.forgetBelief(b.id);
  s.belief({ text: 'Goes to the gym after class', data: {}, confidence: 0.9, source: 'inferred' });
  assert.equal(s.beliefs().length, 0);
});

test('events filter by since, kind and limit and round-trip data', () => {
  let now = 1000;
  const s = new MindStore({ file: ':memory:', now: () => now });
  s.record('presence', { state: 'return' });
  now = 2000; s.record('talk', { n: 1 });
  now = 3000; s.record('talk', { n: 2 });
  assert.deepEqual(s.events({ kind: 'talk' }).map(e => e.data.n), [1, 2]);
  assert.deepEqual(s.events({ since: 2000 }).map(e => e.at), [2000, 3000]);
  assert.deepEqual(s.events({ limit: 1 }).map(e => e.data), [{ n: 2 }]);
  assert.throws(() => s.record('transcript', {}), /kind/);
});

test('raised, embedding, and restore of unrelated topics', () => {
  let now = 5000;
  const s = new MindStore({ file: ':memory:', now: () => now });
  const a = s.topic({ key: 'a', kind: 'habit', label: 'gym', embedding: [0.1, 0.2] });
  assert.deepEqual(a.embedding, [0.1, 0.2]);
  s.raised(a.id);
  const r = s.topics()[0];
  assert.equal(r.raisedCount, 1);
  assert.equal(r.lastRaised, 5000);
  const b = s.topic({ key: 'b', kind: 'want', label: 'trip' });
  s.suppress(b.id, null);
  assert.equal(s.restore(a.id), false);
  assert.equal(s.topics({ includeSuppressed: true }).length, 2);
  assert.equal(s.restore(b.id), true);
});

test('beliefs update on same text and clear wipes everything', () => {
  const s = new MindStore({ file: ':memory:' });
  s.belief({ text: 'Likes tea', data: { a: 1 }, confidence: 0.5, source: 'told' });
  const b = s.belief({ text: 'Likes tea', data: { a: 2 }, confidence: 0.8, source: 'inferred' });
  assert.equal(s.beliefs().length, 1);
  assert.equal(b.confidence, 0.8);
  s.record('told', {}); s.topic({ key: 'x', kind: 'interest', label: 'x' });
  s.clear();
  assert.equal(s.beliefs().length + s.events({}).length + s.topics({ includeSuppressed: true }).length, 0);
});

test('gap upsert, ask, answer; dropped gaps stay dropped', () => {
  const s = new MindStore({ file: ':memory:' });
  const g = s.gap({ question: 'What anime is that?', subject: 'Frieren', value: 0.5, source: 'moment' });
  assert.equal(s.gap({ question: '  what anime is   THAT? ', value: 0.9, source: 'thinker' }).id, g.id);
  assert.equal(s.setGap(g.id, 'asked').askedCount, 1);
  s.setGap(g.id, 'dropped');
  assert.equal(s.gap({ question: 'What anime is that?', value: 1, source: 'thinker' }).status, 'dropped');
  assert.equal(s.gaps({ status: 'open' }).length, 0);
});

test('state survives reopening and clear wipes it', t => {
  const file = path.join(t.tmpdir ?? os.tmpdir(), `mind-state-${process.pid}-${Date.now()}.sqlite`);
  t.after(() => fs.rmSync(file, { force: true }));
  let s = new MindStore({ file });
  assert.equal(s.getState('awaySince'), null);
  s.setState('awaySince', 123);
  s.setState('obj', { a: [1, 2] });
  s.close();
  s = new MindStore({ file });
  assert.equal(s.getState('awaySince'), 123);
  assert.deepEqual(s.getState('obj'), { a: [1, 2] });
  s.setGap(s.gap({ question: 'q?', value: 1, source: 'moment' }).id, 'asked');
  s.clear();
  assert.equal(s.getState('awaySince'), null);
  assert.equal(s.gaps().length, 0);
  s.close();
});

test('session events are accepted', () => {
  const s = new MindStore({ file: ':memory:' });
  s.record('session', { subject: 'Frieren', category: 'video', start: 1, end: 2, durationMs: 1 });
  assert.equal(s.events({ kind: 'session' }).length, 1);
});
