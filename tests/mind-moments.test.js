'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Sessions, pickMoment, strongest } = require('../src/main/mind-moments');

const H = 3_600_000, M = 60_000;
test('short absence is nothing, 2 h is a return', () => {
  // Local-time instants so the result does not depend on the machine timezone.
  const at = new Date(2026, 11, 3, 15).getTime();
  const earlier = new Date(2026, 11, 3, 10).getTime();
  assert.equal(pickMoment({ kind: 'return', awayMs: 19 * M, at, lastReturnAt: at - H }), null);
  const m = pickMoment({ kind: 'return', awayMs: 2 * H, at, lastReturnAt: earlier });
  assert.equal(m.type, 'return'); assert.equal(m.value, 0.75); });
test('7 h away is a long return', () => assert.equal(pickMoment({ kind: 'return', awayMs: 7 * H, at: Date.now(), lastReturnAt: Date.now() - 8 * H }).type, 'long-return'));
test('first return after 04:00 local is a long return', () => {
  const today4 = new Date(); today4.setHours(4, 0, 0, 0);
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at: today4.getTime() + 5 * H, lastReturnAt: today4.getTime() - H }).type, 'long-return'); });
test('a null lastReturnAt is a first return; a return since 04:00 is not', () => {
  const today4 = new Date(); today4.setHours(4, 0, 0, 0);
  const at = today4.getTime() + 5 * H;
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at, lastReturnAt: null }).type, 'long-return');
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at, lastReturnAt: today4.getTime() + 2 * H }).type, 'return'); });
test('before 04:00 local the day starts at the previous 04:00', () => {
  const at = new Date(2026, 11, 3, 2).getTime();
  const prev4 = new Date(2026, 11, 2, 4).getTime();
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at, lastReturnAt: prev4 + H }).type, 'return');
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at, lastReturnAt: prev4 - H }).type, 'long-return'); });
test('moments carry key, question and facts', () => {
  const at = new Date(2026, 11, 3, 15).getTime();
  const r = pickMoment({ kind: 'return', awayMs: 2 * H, at, lastReturnAt: at - 3 * H });
  assert.equal(r.question, 'Where was he and how did it go?');
  assert.deepEqual(r.facts, { awayMs: 2 * H, at });
  assert.equal(r.key, `moment:return:2026-12-03:${at}`);
  const s = pickMoment({ kind: 'surfaced', session: { subject: 'Frieren', category: 'gaming', start: at - 20 * M, end: at, durationMs: 20 * M } });
  assert.equal(s.key, 'moment:surfaced:Frieren'); assert.equal(s.question, 'How was Frieren?');
  assert.deepEqual(s.facts, { subject: 'Frieren', durationMs: 20 * M, category: 'gaming', start: at - 20 * M, end: at }); });
test('a 45-minute video session surfaces; a 10-minute one does not', () => {
  assert.equal(pickMoment({ kind: 'surfaced', session: { subject: 'Frieren', category: 'video', durationMs: 45 * M } }).value, 0.6);
  assert.equal(pickMoment({ kind: 'surfaced', session: { subject: 'x', category: 'video', durationMs: 10 * M } }), null);
  assert.equal(pickMoment({ kind: 'surfaced', session: { subject: 'x', category: 'coding', durationMs: 90 * M } }), null); });
test('new subject at most once per hour', () => {
  const hades = { kind: 'subject', subject: 'Hades', category: 'gaming', durationMs: 10 * M, known: false };
  assert.equal(pickMoment({ ...hades, lastNewSubjectAt: 0, at: H }).type, 'new-subject');
  assert.equal(pickMoment({ ...hades, lastNewSubjectAt: H - 10 * M, at: H }), null);
  assert.equal(pickMoment({ ...hades, known: true, lastNewSubjectAt: 0, at: 5 * H }), null); });
test('new subject only for video, gaming or coding, after 10 minutes on it', () => {
  const base = { kind: 'subject', subject: 'Hades', known: false, lastNewSubjectAt: null, at: H };
  for (const category of ['video', 'gaming', 'coding'])
    assert.equal(pickMoment({ ...base, category, durationMs: 10 * M }).type, 'new-subject', category);
  for (const category of ['browsing', 'chat', 'music', 'other', undefined])
    assert.equal(pickMoment({ ...base, category, durationMs: 60 * M }), null, String(category));
  assert.equal(pickMoment({ ...base, category: 'video', durationMs: 10 * M - 1 }), null);
  assert.equal(pickMoment({ ...base, category: 'video' }), null); });
test('working on Stella', () => assert.equal(pickMoment({ kind: 'working', subject: 'Stella', project: '' }).type, 'working'));
test('working matches the selected project case-insensitively, else nothing', () => {
  assert.equal(pickMoment({ kind: 'working', subject: 'myapp', project: 'MyApp' }).value, 0.55);
  assert.equal(pickMoment({ kind: 'working', subject: 'Stella', project: 'MyApp' }), null);
  assert.equal(pickMoment({ kind: 'working', subject: 'other', project: '' }), null); });
test('sessions close on subject change and pause', () => {
  let now = 0; const s = new Sessions({ now: () => now });
  s.activity({ subject: 'Frieren', category: 'video' }); now = 45 * M;
  const closed = s.activity({ subject: 'Stella', category: 'coding' });
  assert.deepEqual(closed, { subject: 'Frieren', category: 'video', start: 0, end: 45 * M, durationMs: 45 * M });
  now = 50 * M; assert.equal(s.pause(48 * M).durationMs, 3 * M); assert.equal(s.current(), null); });
test('same subject keeps the session; empty subject closes it; pause edge cases', () => {
  let now = 0; const s = new Sessions({ now: () => now });
  assert.equal(s.pause(5), null);
  s.activity({ subject: 'A', category: 'video' }); now = 10;
  assert.equal(s.activity({ subject: 'A', category: 'video' }), null);
  assert.deepEqual(s.current(), { subject: 'A', category: 'video', start: 0 });
  now = 20; assert.equal(s.activity({ subject: '', category: 'other' }).durationMs, 20);
  assert.equal(s.current(), null);
  now = 100; s.activity({ subject: 'B', category: 'video' });
  assert.equal(s.pause(50).durationMs, 0); });
test('strongest picks the highest value; ties go to the first', () => {
  assert.equal(strongest([{ value: 0.5 }, { value: 0.75 }, { value: 0.6 }]).value, 0.75);
  const a = { value: 0.6, id: 'a' }, b = { value: 0.6, id: 'b' };
  assert.equal(strongest([a, b]), a); assert.equal(strongest([]), null); });
