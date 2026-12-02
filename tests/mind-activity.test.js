'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { activityCategory } = require('../src/main/mind-activity');

test('activity categories', () => {
  assert.equal(activityCategory('Code'), 'coding');
  assert.equal(activityCategory('chrome', 'Crunchyroll - Watch'), 'video');
  assert.equal(activityCategory('Spotify'), 'music');
  assert.equal(activityCategory('Discord'), 'chat');
  assert.equal(activityCategory('notepad'), 'other');
});

test('app names are matched case-insensitively and without .exe', () => {
  assert.equal(activityCategory('Code.exe'), 'coding');
  assert.equal(activityCategory('devenv.EXE'), 'coding');
  assert.equal(activityCategory('steam'), 'gaming');
  assert.equal(activityCategory('EpicGamesLauncher'), 'gaming');
  assert.equal(activityCategory('WhatsApp'), 'chat');
});

test('browsers are browsing unless the title says video', () => {
  assert.equal(activityCategory('firefox'), 'browsing');
  assert.equal(activityCategory('msedge', 'Some article'), 'browsing');
  assert.equal(activityCategory('chrome', 'cats - YouTube'), 'video');
  assert.equal(activityCategory('msedge', 'Twitch'), 'video');
});

test('titles do not affect non-browser apps and bad input is safe', () => {
  assert.equal(activityCategory('notepad', 'YouTube notes'), 'other');
  assert.equal(activityCategory(undefined), 'other');
  assert.equal(activityCategory('', 'x'), 'other');
});
