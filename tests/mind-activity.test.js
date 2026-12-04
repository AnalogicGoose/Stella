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

const { describeActivity, isSensitiveTitle } = require('../src/main/mind-activity');

test('vs code folder is the subject', () => assert.deepEqual(
  describeActivity('Code', 'mind.js - Stella - Visual Studio Code'),
  { category: 'coding', subject: 'Stella', title: 'mind.js - Stella - Visual Studio Code' }));
test('crunchyroll show name', () => assert.equal(
  describeActivity('firefox', 'Frieren - Episode 12 - Watch on Crunchyroll - Mozilla Firefox').subject, 'Frieren'));
test('terminal is coding with folder subject', () => {
  const d = describeActivity('WindowsTerminal', 'C:\\Users\\gabri\\OneDrive\\Documentos\\ChatGPT\\Stella');
  assert.equal(d.category, 'coding'); assert.equal(d.subject, 'Stella'); });
test('chatgpt is chat', () => assert.equal(describeActivity('ChatGPT', 'ChatGPT').category, 'chat'));
test('titles off: no title, subject falls back to app', () => assert.deepEqual(
  describeActivity('firefox', 'Frieren - Episode 12 - Watch on Crunchyroll - Mozilla Firefox', { titles: false }),
  { category: 'browsing', subject: 'firefox', title: null }));
for (const [app, title] of [['firefox', 'Mi banco - Santander - Mozilla Firefox'], ['msedge', 'New tab - InPrivate - Microsoft Edge'], ['1Password', 'Vault']])
  test(`sensitive never stored: ${title}`, () => { const d = describeActivity(app, title); assert.equal(d.title, null); assert.equal(d.subject, null); });

test('en and em dash separators work', () => {
  assert.equal(describeActivity('Code', 'a.js \u2013 Stella \u2013 Visual Studio Code').subject, 'Stella');
  assert.equal(describeActivity('chrome', 'Frieren \u2014 Episode 3 \u2014 Crunchyroll \u2014 Google Chrome').subject, 'Frieren');
});
test('youtube video name, plain site, and terminals/ai apps', () => {
  assert.equal(describeActivity('chrome', 'Lofi mix | Beats - YouTube - Google Chrome').subject, 'Lofi mix');
  assert.equal(describeActivity('msedge', 'Some article - example.com - Microsoft Edge').subject, 'example.com');
  assert.equal(describeActivity('pwsh.exe', 'C:/dev/proj/').category, 'coding');
  assert.equal(describeActivity('pwsh.exe', 'C:/dev/proj/').subject, 'proj');
  assert.equal(describeActivity('Claude').category, 'chat');
  assert.equal(describeActivity('notepad').subject, 'notepad');
});
test('long titles are capped and sensitivity helper works', () => {
  const d = describeActivity('notepad', 'x'.repeat(300));
  assert.equal(d.title.length, 200); assert.equal(d.subject.length, 80);
  assert.equal(isSensitiveTitle('chrome', 'PayPal: Summary'), true);
  assert.equal(isSensitiveTitle('chrome', 'Otherwise nice'), false);
  assert.equal(isSensitiveTitle('KeePassXC', ''), true);
  assert.equal(isSensitiveTitle('chrome', 'Wise - transfer'), true);
});

test('I3: a leading YouTube notification count is not part of the subject', () => {
  const a = describeActivity('chrome.exe', '(2) Lofi beats - YouTube - Google Chrome');
  const b = describeActivity('chrome.exe', '(3) Lofi beats - YouTube - Google Chrome');
  assert.equal(a.subject, 'Lofi beats');
  assert.equal(b.subject, a.subject);
});

test('I4: in Gaming mode an unknown foreground app is a game', () => {
  assert.equal(describeActivity('eldenring.exe', 'ELDEN RING™').category, 'other');
  const game = describeActivity('eldenring.exe', 'ELDEN RING™', { gaming: true });
  assert.equal(game.category, 'gaming');
  assert.equal(game.subject, 'ELDEN RING™');
  assert.equal(describeActivity('eldenring.exe', '', { titles: false, gaming: true }).category, 'gaming');
  assert.equal(describeActivity('Code', 'mind.js - Stella - Visual Studio Code', { gaming: true }).category, 'coding');
  assert.equal(describeActivity('chrome', 'cats - YouTube', { gaming: true }).category, 'video');
});

test('I6: browser password vaults are sensitive windows', () => {
  for (const title of ['Bitwarden Web vault - Google Chrome', '1Password - Mozilla Firefox', 'LastPass Vault - Microsoft Edge',
    'KeePassXC Web - Google Chrome', 'Dashlane - Google Chrome', 'Proton Pass - Google Chrome']) {
    const d = describeActivity('chrome.exe', title);
    assert.equal(d.title, null, title);
    assert.equal(d.subject, null, title);
  }
});

test('minor 7: a PowerShell prompt title gives the folder as the subject', () => {
  assert.equal(describeActivity('WindowsTerminal.exe', 'PS C:\\Users\\gabri\\OneDrive\\Documentos\\ChatGPT\\Stella>').subject, 'Stella');
  assert.equal(describeActivity('pwsh.exe', 'PS C:\\dev\\proj> ').subject, 'proj');
});
