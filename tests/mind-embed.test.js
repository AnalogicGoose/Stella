'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { embed, cosine, relatedness } = require('../src/main/mind-embed');

test('embed returns null when Ollama is unreachable', async () => {
  assert.equal(await embed('hi', { fetchImpl: async () => { throw Error('ECONNREFUSED'); } }), null);
});

test('embed reads the first vector and posts the expected request', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ embeddings: [[0.6, 0.8]] }) }; };
  assert.deepEqual(await embed('hi', { fetchImpl }), [0.6, 0.8]);
  assert.match(seen.url, /\/api\/embed$/);
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.redirect, 'error');
  assert.ok(seen.init.signal);
  assert.deepEqual(JSON.parse(seen.init.body), { model: 'nomic-embed-text', input: 'hi', keep_alive: '5m' });
});

test('embed returns null for bad responses and empty input', async () => {
  assert.equal(await embed('hi', { fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }), null);
  assert.equal(await embed('hi', { fetchImpl: async () => ({ ok: true, json: async () => ({ embeddings: [] }) }) }), null);
  assert.equal(await embed('hi', { fetchImpl: async () => ({ ok: true, json: async () => ({ embeddings: [['x']] }) }) }), null);
  assert.equal(await embed('hi', { fetchImpl: async () => ({ ok: true, json: async () => { throw Error('bad json'); } }) }), null);
  assert.equal(await embed('', { fetchImpl: async () => { throw Error('should not be called'); } }), null);
});

test('embed honours the caller signal', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetchImpl = async (url, init) => { init.signal.throwIfAborted(); return { ok: true, json: async () => ({ embeddings: [[1]] }) }; };
  assert.equal(await embed('hi', { fetchImpl, signal: controller.signal }), null);
});

test('cosine handles identical, orthogonal and degenerate vectors', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([0, 0], [1, 0]), 0);
  assert.equal(cosine([1, 0], [1]), 0);
});

test('relatedness falls back to word overlap', () => {
  assert.ok(relatedness({ label: 'night market memories' }, { label: 'memories night market tea' }) > 0.5);
  assert.equal(relatedness({ label: 'alpha beta' }, { label: 'gamma delta' }), 0);
});

test('relatedness uses cosine when both embeddings exist', () => {
  assert.equal(relatedness({ label: 'a', embedding: [1, 0] }, { label: 'b', embedding: [1, 0] }), 1);
  assert.equal(relatedness({ label: 'same words', embedding: [1, 0] }, { label: 'same words' }), 1);
});

test('relatedness is 0 when a label has no words longer than 2 chars', () => {
  assert.ok(relatedness({ label: 'AI' }, { label: 'UI' }) < 0.9);
  assert.equal(relatedness({ label: '' }, { label: '' }), 0);
  assert.equal(relatedness({ label: 'AI' }, { label: 'night market' }), 0);
});
