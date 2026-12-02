'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyReaction } = require('../src/main/mind-reactions');

const noEmbed = async () => null;
const run = (text, embedFn = noEmbed) => classifyReaction({ text, latencyMs: 1, embedFn });

for (const text of ['forget that', 'ugh, stop bringing up that market thing', 'olvídate de eso ya', 'ya basta con eso', 'drop it please',
  'Olvídalo', 'esquece isso', 'não me interessa, para de falar', 'arrête avec ça', 'oublie ça', 'I’m not interested'])
  test(`dismissed: ${text}`, async () => assert.equal(await run(text), 'dismissed'));

for (const text of ['not now', 'ahora no', 'más tarde', 'dame un minuto', 'agora não', 'plus tard', "I'm busy"])
  test(`later: ${text}`, async () => assert.equal(await run(text), 'later'));

test('dismissed wins over later', async () => assert.equal(await run('forget that, not now'), 'dismissed'));
test('stop alone is not a dismissal', async () => assert.equal(await run('stop'), 'short'));
test('ignored', async () => assert.equal(await classifyReaction({ text: null, latencyMs: 60000, embedFn: noEmbed }), 'ignored'));
test('short', async () => assert.equal(await run('ok cool'), 'short'));
test('engaged', async () => assert.equal(await run('yeah I went this morning, legs are dead'), 'engaged'));

test('embedding prototype catches paraphrase', async () => {
  const embedFn = async () => [1, 0];
  assert.equal(await run('I really never want to hear about that again', embedFn), 'dismissed');
});

test('prototypes are embedded once per embedFn', async () => {
  let calls = 0;
  const embedFn = async (t) => { calls += 1; return t.startsWith('x') ? [0, 1] : [1, 0]; };
  assert.equal(await run('xx one two three four', embedFn), 'engaged');
  const first = calls;
  await run('xx again please now ok', embedFn);
  assert.equal(calls - first, 1);
});
