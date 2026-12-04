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
  // /memory delete-all resets the mind through Mind's full reset (store, urge, in-flight thought, pending triggers).
  assert.match(src, /function clearMind\(\) \{ autonomy\.route\('\/mind reset'\); \}/);
  assert.equal(src.match(/clearMind\(\)/g).length, 3, 'defined once and called from both delete-all paths');
  // Gaming mode and fullscreen abort a running local thought.
  assert.match(src, /patch\.gamingMode === true\) autonomy\?\.cancel\(\)/);
  assert.match(src, /if \(active\) \{ autonomy\?\.cancel\(\);/);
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

test('mind calls keep the model warm briefly and session events report returns', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.match(src, /const mindChat = [^;]*keepAlive: '2m'/s);
  assert.match(src, /const mindThink = [^;]*keepAlive: '2m', numPredict: 1200/s);
  assert.match(src, /new Thinker\(\{ store: mindStore, chat: mindThink,/);
  assert.match(src, /local: mindChat/);
  assert.match(src, /autonomy\.observeSession\(event\); autonomy\.touch\(\); autonomy\.observe\('presence', \{ state: event \}\);/);
  assert.ok(!src.includes('autonomy.observeIdle(null)'));
});

test('main.js wiring', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  for (const s of ['describeActivity(', 'whatStellaKnows', 'stella-codex-mind', 'mindCodex', 'observeSession(event)']) assert.ok(src.includes(s), s);
  // Titles are gated upstream and subjects (not categories) decide what is sent.
  assert.match(src, /describeActivity\([^)]*\{ titles: p\.contextTitles, gaming: config\.load\(\)\.gamingMode === true \}\)/);
  // In Gaming mode an unknown foreground app counts as a game, and idle while gaming is not an absence.
  assert.match(src, /isGaming: \(\) => config\.load\(\)\.gamingMode === true/);
  assert.ok(!src.includes('lastActivityCategory'));
  // The mind's own Codex client, cancelled on quit; interest collaboration keeps the cognitive one.
  assert.match(src, /codex: mindCodex/);
  assert.match(src, /mindBrain\.cancel\(\)/);
  assert.match(src, /new InterestCollaboration\(\{ interests, infer: inferCognitive/);
  assert.match(src, /isFullscreen: \(\) => fullscreenState\.active/);
  assert.match(src, /project: \(\) => goals\(\)\.projects\.selected\(\)\?\.name \|\| ''/);
  // Gaming mode reads the foreground natively, under the same toggles.
  assert.match(src, /require\('\.\/native-windows'\)\.context\(/);
});
