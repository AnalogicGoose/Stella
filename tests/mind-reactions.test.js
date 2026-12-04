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

// Ordinary requests that only contain a dismissal or "later" word somewhere are not reactions.
const { standaloneReaction } = require('../src/main/mind-reactions');
const ORDINARY = ["don't forget it, I want to keep working on that", "I don't care about the price, I want it",
  'drop it in the downloads folder please', "I was busy all day building it, it's going great", 'see you later!'];
for (const text of ORDINARY) {
  test(`matched reply is neither dismissed nor later: ${text}`, async () =>
    assert.ok(['engaged', 'short'].includes(await run(text))));
  test(`unmatched message is not a reaction: ${text}`, () => assert.equal(standaloneReaction(text), null));
}
for (const text of ['no olvides eso', 'never drop it', 'do not forget that', 'não esqueça isso', 'no forget it'])
  test(`negated dismissal is not a dismissal: ${text}`, async () => assert.notEqual(await run(text), 'dismissed'));
for (const text of ['esqueça isso', 'esquecer isso', 'esquece'])
  test(`Portuguese dismissal: ${text}`, async () => assert.equal(await run(text), 'dismissed'));
for (const text of ['forget that', 'Drop it.', 'olvídate de eso', 'ok, forget it', 'esqueça isso', 'ya basta', 'forget that, not now'])
  test(`standalone dismissal: ${text}`, () => assert.equal(standaloneReaction(text), 'dismissed'));
for (const text of ['not now', 'Ahora no.', 'later', 'más tarde', 'not now, sorry'])
  test(`standalone later: ${text}`, () => assert.equal(standaloneReaction(text), 'later'));
test('standalone rules stop at six words', () =>
  assert.equal(standaloneReaction('please please please please please forget that'), null));
test('slash commands are never reactions', async () => {
  assert.equal(await run('/mind forget 3'), null);
  assert.equal(standaloneReaction('/interests dismiss 1'), null);
});

for (const t of ["that's wrong", "that’s not true", 'Not quite', 'eso no es cierto', 'No es así', 'te equivocas'])
  test(`correction: ${t}`, async () => assert.equal(await run(t), 'correction'));
for (const t of ["that's wrong", 'eso no es cierto', 'No es así', 'te equivocas'])
  test(`standalone correction: ${t}`, () => assert.equal(standaloneReaction(t), 'correction'));
test('dismissal still wins over correction', async () => assert.equal(await run('forget that'), 'dismissed'));
test('a long sentence containing a correction phrase is not a correction', async () =>
  assert.equal(await run("that's wrong but I really liked the video you showed me yesterday"), 'engaged'));
test('slash commands are not corrections', async () => assert.equal(await run('/wrong'), null));

const { correctionRest } = require('../src/main/mind-reactions');
test('I7: a correction followed by more words yields the rest of the reply', () => {
  assert.equal(correctionRest('eso no es cierto, fui a clase'), 'fui a clase');
  assert.equal(correctionRest("No, that's wrong. I was at my cousin's place"), "I was at my cousin's place");
  assert.equal(correctionRest('Eso no es así: estuve en la biblioteca'), 'estuve en la biblioteca');
  assert.equal(correctionRest('eso no es cierto'), null);
  assert.equal(correctionRest('eso no es cierto.'), null);
  assert.equal(correctionRest('I went to class, that is wrong'), null);
  assert.equal(correctionRest('/mind eso no es cierto, x'), null);
});
