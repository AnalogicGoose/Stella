'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SpeechOutput } = require('../src/main/tts');

test('main.js no longer references the old proactive system', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  for (const gone of ['ProactiveConversation', 'ReflectionEngine', 'InitiativeTrial', "require('./proactive-conversation')"])
    assert.ok(!src.includes(gone), gone);
  assert.ok(src.includes("require('./mind')"));
  assert.ok(src.includes('mindStore.clear()'));
});

test('old timer modules are gone', () => {
  for (const f of ['proactive-conversation.js', 'cognitive-reflection.js', 'initiative-trial.js'])
    assert.equal(fs.existsSync(path.join(__dirname, '../src/main', f)), false, f);
});

test('speech output reports busy while a line is being synthesized', () => {
  const tts = new SpeechOutput({ root: '.', config: () => ({}), allowed: () => true });
  assert.equal(tts.busy, false);
  tts.job = { kill() {} };
  assert.equal(tts.busy, true);
  tts.cancel(false);
  assert.equal(tts.busy, false);
  tts.qwen.current = { id: 'x' };
  assert.equal(tts.busy, true);
});
