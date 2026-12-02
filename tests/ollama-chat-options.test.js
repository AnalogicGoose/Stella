'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ollama = require('../src/main/ollama');

// Captures the /api/chat body ollama.chat sends, with a fake local model.
async function sentBody(options) {
  const original = global.fetch;
  let body;
  global.fetch = async (url, init) => {
    if (String(url).endsWith('/api/show')) return new Response(JSON.stringify({ details: { parameter_size: '9B' } }));
    body = JSON.parse(init.body);
    return new Response(`${JSON.stringify({ message: { content: '{}' }, done: true })}\n`);
  };
  try { await ollama.chat({ model: 'qwen3.5:9b', messages: [{ role: 'user', content: 'hi' }], schema: { type: 'object' }, ...options }, () => {}); }
  finally { global.fetch = original; }
  return body;
}

test('chat keeps its defaults for existing callers', async () => {
  const body = await sentBody({});
  assert.equal(body.keep_alive, 0);
  assert.equal(body.options.num_predict, 400);
});

test('chat accepts keepAlive and numPredict', async () => {
  const body = await sentBody({ keepAlive: '2m', numPredict: 1200 });
  assert.equal(body.keep_alive, '2m');
  assert.equal(body.options.num_predict, 1200);
});
