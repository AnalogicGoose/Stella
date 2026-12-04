'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { composeLine, validate, similar } = require('../src/main/mind-voice');

const say = message => async () => JSON.stringify({ speak: true, message });
const fail = async () => { throw Error('down'); };

test('codex failure falls back to local', async () => {
  const r = await composeLine({ candidate: { kind: 'question', content: 'class on Tuesdays?' }, recentlySaid: [], language: 'en',
    codex: fail, local: say('Tuesdays you vanish 3 to 5. Class?') });
  assert.deepEqual(r, { text: 'Tuesdays you vanish 3 to 5. Class?', by: 'local' });
});
test('codex result is used when valid', async () => {
  const r = await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en',
    codex: say('Found something fun.'), local: fail });
  assert.deepEqual(r, { text: 'Found something fun.', by: 'codex' });
});
test('invalid codex output falls back to local', async () => {
  const r = await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en',
    codex: async () => 'not json', local: say('Hello there.') });
  assert.equal(r.by, 'local');
});
test('both failing returns null without throwing', async () => {
  assert.equal(await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en', codex: fail, local: fail }), null);
});
test('speak=false is a decline, not a failure', async () => {
  const quiet = async () => JSON.stringify({ speak: false, message: '' });
  assert.deepEqual(await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en', codex: quiet, local: quiet }),
    { declined: true, by: 'codex' });
});
test('near-repeat of a recent line is declined', async () => {
  const s = say('How was the gym today?');
  assert.deepEqual(await composeLine({ candidate: { kind: 'question', content: 'gym' }, recentlySaid: ['How was the gym today, boss?'], language: 'en', codex: s, local: s }),
    { declined: true, by: 'codex' });
});
test('an aborted compose returns null at once and never falls through to local', async () => {
  const controller = new AbortController();
  let localCalls = 0, seen;
  const pending = composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en',
    codex: (req, signal) => { seen = signal; return new Promise(() => {}); },
    local: async () => { localCalls++; return JSON.stringify({ speak: true, message: 'Hi.' }); }, signal: controller.signal });
  await new Promise(r => setImmediate(r));
  controller.abort();
  assert.equal(await pending, null);
  assert.equal(seen.aborted, true);
  assert.equal(localCalls, 0);
});
test('request carries schema, persona and untrusted candidate data', async () => {
  let seen;
  await composeLine({ candidate: { kind: 'share', content: 'c', extra: 1 }, recentlySaid: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], language: 'es',
    codex: async (req, signal) => { seen = { req, signal }; return JSON.stringify({ speak: true, message: 'Hola.' }); }, local: fail });
  assert.ok(seen.signal instanceof AbortSignal);
  assert.equal(seen.req.schema.required.join(), 'speak,message');
  const user = JSON.parse(seen.req.messages.at(-1).content);
  assert.deepEqual(user, { language: 'es', candidate: { kind: 'share', content: 'c', extra: 1 }, recentlySaid: ['b', 'c', 'd', 'e', 'f', 'g'] });
  assert.match(seen.req.messages[0].content, /Stella/);
  assert.match(seen.req.messages[0].content, /because you want to/);
});
test('validate and similar behave as before', () => {
  assert.throws(() => validate({ speak: true, message: ' ' }));
  assert.throws(() => validate({ speak: true, message: 'a', extra: 1 }));
  assert.deepEqual(validate({ speak: true, message: ' hi ' }), { speak: true, message: 'hi' });
  assert.ok(similar('the gym today', 'the gym today') > 0.9);
});
test('known facts reach the composer as guesses', async () => {
  let seen;
  await composeLine({ candidate: { kind: 'question', topic: 'return', content: '{}', known: ['Goes to the gym after class', 7, ''] },
    recentlySaid: [], language: 'en',
    codex: async req => { seen = req; return JSON.stringify({ speak: true, message: 'Back from the gym?' }); }, local: fail });
  assert.match(seen.messages[0].content, /If known facts are given, you may build on them as a guess, never as a certainty\./);
  assert.deepEqual(JSON.parse(seen.messages[1].content).candidate.known, ['Goes to the gym after class']);
});
