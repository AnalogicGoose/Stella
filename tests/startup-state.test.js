'use strict';
// Every launch starts fresh: awake (never put away) and active (never in game mode), and only the
// control-room switch can make her start with Windows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('a fresh run resets game mode and away mode, keeping everything else', () => {
  const { freshRun } = require('../src/main/fresh-run.js');
  assert.deepEqual(freshRun({ gamingMode: true, visible: false, volume: 0.5 }), { gamingMode: false, visible: true, volume: 0.5 });
});

test('defaults: awake and not in game mode', () => {
  const { DEFAULTS } = require('../src/main/config.js');
  assert.equal(DEFAULTS.visible, true);
  assert.equal(DEFAULTS.gamingMode, false);
});

test('config load starts every run fresh', () => {
  assert.match(read('src/main/config.js'), /freshRun\(/);
});

test('start with Windows is only ever turned on from its switch', () => {
  const main = read('src/main/main.js');
  const calls = main.split('\n').filter(line => line.includes('setLoginItemSettings'));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /case 'startup':.*openAtLogin: value/);
  assert.doesNotMatch(main, /openAtLogin:\s*true/);
});

test('she never starts put away', () => {
  const app = read('src/renderer/js/app.js');
  const entrance = app.slice(app.indexOf('// entrance:'), app.indexOf("host.companionEvent?.('startup')"));
  assert.ok(entrance.length > 0);
  assert.doesNotMatch(entrance, /stowNow\(/);
});
