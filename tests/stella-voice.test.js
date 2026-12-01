'use strict';
// Guard for Stella's FRIDAY-style voice: no pet names in her prompt examples or shipped local lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHARACTER_VOICE, PERSONALITY_SUMMARY } = require('../src/main/personality');
const { guideLine, KINDS } = require('../src/main/guide-lines');

const PET_NAMES = /\b(?:sweetheart|darling|baby|mommy|good boy|my boy|honey|handsome)\b|cariño|bebé|mami|mon c(?:oe|œ)ur|mon chou|querid[oa]|милый/i;
const LANGS = ['en', 'es', 'fr', 'pt', 'ru'];

test('the character voice is the confident partner, not the romantic companion', () => {
  assert.match(CHARACTER_VOICE, /real heart/);
  assert.match(CHARACTER_VOICE, /"boss"/);
  assert.match(PERSONALITY_SUMMARY, /boss/);
  assert.doesNotMatch(CHARACTER_VOICE, /mommy|tsundere|jealous|possessive|baby talk/i);
  const examples = CHARACTER_VOICE.slice(CHARACTER_VOICE.indexOf('Original examples'));
  assert.doesNotMatch(examples, PET_NAMES, 'tone examples use no pet names');
});

test('local guide lines use no pet names in any language', () => {
  for (const lang of LANGS) for (const kind of KINDS) assert.doesNotMatch(guideLine(kind, lang), PET_NAMES, `${lang}/${kind}`);
});

test('reminder lines and welcomes use no pet names, and welcomes say "boss" only sometimes', async () => {
  const fs = require('node:fs');
  const reminders = fs.readFileSync(require.resolve('../src/main/reminder-delivery.js'), 'utf8');
  assert.doesNotMatch(reminders.slice(reminders.indexOf('const LINES'), reminders.indexOf('const PLAIN')), PET_NAMES);
  const { WELCOMES } = await import('../src/renderer/js/welcome.js');
  for (const [lang, lines] of Object.entries(WELCOMES)) {
    for (const line of lines) assert.doesNotMatch(line, PET_NAMES, `${lang}: ${line}`);
    const boss = lines.filter(line => /\b(?:boss|jefe)\b/i.test(line)).length;
    assert.ok(boss > 0 && boss <= lines.length / 3, `${lang}: "boss" in ${boss} of ${lines.length} welcomes`);
    assert.equal(new Set(lines).size, lines.length, `${lang}: no duplicate welcomes`);
  }
});
