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
test('speak=false returns null', async () => {
  const quiet = async () => JSON.stringify({ speak: false, message: '' });
  assert.equal(await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en', codex: quiet, local: quiet }), null);
});
test('near-repeat of a recent line is rejected', async () => {
  const s = say('How was the gym today?');
  assert.equal(await composeLine({ candidate: { kind: 'question', content: 'gym' }, recentlySaid: ['How was the gym today, boss?'], language: 'en', codex: s, local: s }), null);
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
