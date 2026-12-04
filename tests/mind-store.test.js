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

test('a gap with an occurrence key gets its own row even for the same question', () => {
  const s = new MindStore({ file: ':memory:' });
  const first = s.gap({ question: 'Where was he and how did it go?', value: 0.75, source: 'moment', key: 'moment:return:1' });
  s.setGap(first.id, 'answered');
  const second = s.gap({ question: 'Where was he and how did it go?', value: 0.75, source: 'moment', key: 'moment:return:2' });
  assert.notEqual(second.id, first.id);
  assert.equal(second.status, 'open');
  assert.equal(second.occurrence, 'moment:return:2');
  assert.equal(s.gap({ question: 'Where was he and how did it go?', value: 0.9, source: 'moment', key: 'moment:return:2' }).id, second.id);
  // Gaps without a key still upsert by question and never collide with keyed rows.
  const plain = s.gap({ question: 'Where was he and how did it go?', value: 0.5, source: 'thinker' });
  assert.ok(![first.id, second.id].includes(plain.id));
  assert.equal(s.gap({ question: 'where was he and how did it go?', value: 0.5, source: 'thinker' }).id, plain.id);
});

test('an existing database without the occurrence column is migrated', t => {
  const file = path.join(t.tmpdir ?? os.tmpdir(), `mind-gaps-${process.pid}-${Date.now()}.sqlite`);
  t.after(() => fs.rmSync(file, { force: true }));
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE gaps (
    id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
    question TEXT NOT NULL, subject TEXT, value REAL NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', asked_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, asked_at INTEGER, answered_at INTEGER);
    INSERT INTO gaps(key,question,value,source,created_at) VALUES ('old?','Old?',0.5,'thinker',1);`);
  old.close();
  const s = new MindStore({ file });
  assert.equal(s.gaps().length, 1);
  const g = s.gap({ question: 'Old?', value: 0.5, source: 'moment', key: 'moment:x:1' });
  assert.equal(g.occurrence, 'moment:x:1');
  assert.equal(s.gaps().length, 2);
  s.close();
  // Opening again does not fail on the existing column.
  new MindStore({ file }).close();
});

test('hasActivitySubject finds an earlier activity event by subject', () => {
  const s = new MindStore({ file: ':memory:' });
  assert.equal(s.hasActivitySubject('Frieren'), false);
  s.record('activity', { app: 'firefox', category: 'video', subject: 'Frieren' });
  s.record('session', { subject: 'Dandadan', durationMs: 1 });
  s.record('activity', { app: 'code', category: 'coding' });
  assert.equal(s.hasActivitySubject('Frieren'), true);
  assert.equal(s.hasActivitySubject('Dandadan'), false, 'only activity events count');
  assert.equal(s.hasActivitySubject('frieren'), false, 'exact match');
});

test('unask undoes an ask without touching other statuses', () => {
  const s = new MindStore({ file: ':memory:' });
  const g = s.gap({ question: 'What game is he playing?', value: 0.5, source: 'thinker' });
  s.setGap(g.id, 'asked');
  const back = s.unask(g.id);
  assert.equal(back.status, 'open');
  assert.equal(back.askedCount, 0);
  assert.equal(s.unask(g.id).askedCount, 0, 'an open gap is left as it is');
  s.setGap(g.id, 'asked'); s.setGap(g.id, 'answered');
  assert.equal(s.unask(g.id).status, 'answered');
  // setGap keeps its behaviour: open does not change the count.
  const h = s.gap({ question: 'Other?', value: 0.5, source: 'thinker' });
  s.setGap(h.id, 'asked');
  assert.equal(s.setGap(h.id, 'open').askedCount, 1);
});

test('minor 2: getGap reads one gap; prune deletes old settled gaps and old moment gaps', () => {
  const DAY = 86_400_000;
  let now = 1_000 * DAY;
  const s = new MindStore({ file: ':memory:', now: () => now });
  const answered = s.gap({ question: 'Answered long ago?', value: 0.5, source: 'thinker' });
  s.setGap(answered.id, 'asked'); s.setGap(answered.id, 'answered');
  const dropped = s.gap({ question: 'Dropped long ago?', value: 0.5, source: 'thinker' });
  s.setGap(dropped.id, 'dropped');
  const open = s.gap({ question: 'Still open?', value: 0.5, source: 'thinker' });
  const moment = s.gap({ question: 'Where was he?', value: 0.75, source: 'moment', key: 'moment:return:old' });
  assert.equal(s.getGap(open.id).question, 'Still open?');
  assert.equal(s.getGap(9999), null);
  now += 8 * DAY;
  const recentMoment = s.gap({ question: 'Where was he?', value: 0.75, source: 'moment', key: 'moment:return:new' });
  s.prune();
  assert.equal(s.getGap(moment.id), null, 'moment gaps older than 7 days go');
  assert.ok(s.getGap(recentMoment.id));
  assert.ok(s.getGap(answered.id), 'settled gaps are kept for 120 days');
  now += 120 * DAY;
  s.prune();
  assert.equal(s.getGap(answered.id), null);
  assert.equal(s.getGap(dropped.id), null);
  assert.ok(s.getGap(open.id), 'open thinker gaps are kept');
});
