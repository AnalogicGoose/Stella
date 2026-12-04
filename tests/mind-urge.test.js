'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Urge } = require('../src/main/mind-urge');

const cand = (topicId, value = 1) => ({ topicId, kind: 'share', content: String(topicId), value, weight: 1, novelty: 1 });

test('pull decays and crosses threshold only when strong', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add({ topicId: 1, kind: 'question', content: 'x', value: 0.9, weight: 1, novelty: 1 });
  assert.equal(u.ready().topicId, 1);
  now += 20 * 60_000; assert.equal(u.ready(), null);
});
test('45 s guard after speaking', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add(cand(1)); u.spoke(1);
  u.add(cand(2));
  assert.equal(u.ready(), null); now += 45_000; assert.equal(u.ready().topicId, 2);
});
test('same topicId replaces; weak pulls are pruned; strongest wins', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add(cand(1, 0.1)); u.add(cand(1, 0.2));
  assert.equal(u.current().length, 1);
  u.add(cand(2, 0.9)); u.add(cand(3, 0.01));
  assert.deepEqual(u.current().map(c => c.topicId).sort(), [1, 2]);
  assert.equal(u.ready().topicId, 2);
  now += 3 * 60 * 60_000; assert.deepEqual(u.current(), []);
});
test('drop and clear; clear keeps the guard', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add(cand(1)); u.add(cand(2)); u.drop(1);
  assert.deepEqual(u.current().map(c => c.topicId), [2]);
  u.spoke(2); u.add(cand(3)); u.clear();
  assert.deepEqual(u.current(), []);
  u.add(cand(4)); assert.equal(u.ready(), null);
  now += 45_000; assert.equal(u.ready().topicId, 4);
});
