'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { CompanionInterests, validate } = require('../src/main/companion-interests');
const { InterestCollaboration } = require('../src/main/interest-collaboration');
const idea = { domain: 'worldbuilding', focus: 'Map a tiny impossible city', question: 'What if its alleys changed with the weather?',
  rationale: 'A simple rule could make a playful fictional place.', continuationId: null };
const draft = { decision: 'draft', draft: 'In rain, the alleys lead to the same bakery.',
  nextStep: 'Give the bakery a reason to move at dawn.' };
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stella-interests-')), file = path.join(dir, 'interests.sqlite');
  let now = new Date(2026, 10, 7, 8).getTime(), cfg = {}, db, service;
  const open = () => { db = new DatabaseSync(file); service = new CompanionInterests({ db, settings: () => cfg, now: () => now }); };
  open();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const deps = { model: 'test', signal: new AbortController().signal, valid() {} };
  return { get service() { return service; }, deps, now: () => now, settings: () => cfg,
    config(value) { cfg = value; }, advance(ms = 86_400_000) { now += ms; }, restart() { db.close(); open(); },
    patch(value) { cfg = { ...cfg, ...value }; },
    generate(value = idea) { return service.refresh({ ...deps, infer: async () => JSON.stringify(value) }); } };
}

test('chosen interests persist and develop without equating a mention with completed work', async t => {
  const f = fixture(t); assert.equal(await f.generate(), true);
  assert.equal(f.service.list()[0].status, 'curious');
  f.service.discussed(1); f.restart();
  assert.equal(f.service.list()[0].mentions, 1); assert.equal(f.service.list()[0].status, 'exploring');
  assert.deepEqual(f.service.candidates(), []);
  f.advance(6 * 3_600_000); assert.equal(f.service.candidates().length, 1);
  f.advance();
  assert.equal(await f.generate({ ...idea, continuationId: 1, question: 'Could the city use one moving bridge?' }), true);
  assert.equal(f.service.context()[0].question, 'Could the city use one moving bridge?');
  assert.equal(f.service.list()[0].mentions, 1);
  assert.match(f.service.context()[0].note, /does not establish subjective experience/);
});

test('daily attempts survive restart, malformed output and clearing without a burst', async t => {
  const f = fixture(t); let calls = 0;
  const infer = async () => { calls++; return 'broken'; };
  assert.equal(await f.service.refresh({ ...f.deps, infer }), false);
  f.restart(); f.service.route('/interests clear', f.patch);
  assert.equal(await f.service.refresh({ ...f.deps, infer }), false);
  f.advance(15 * 3_600_000); assert.equal(await f.generate(), false);
  f.advance(9 * 3_600_000); assert.equal(await f.generate(), true);
  assert.equal(calls, 1);
});

test('user pauses, dismissals and resolutions are not overwritten or revived', async t => {
  const f = fixture(t); await f.generate();
  f.service.route('/interests pause 1', f.patch); assert.deepEqual(f.service.context(), []);
  f.advance(); assert.equal(await f.generate({ ...idea, continuationId: 1 }), false);
  f.service.route('/interests resume 1', f.patch); assert.equal(f.service.context().length, 1);
  f.service.route('/interests dismiss 1', f.patch); f.advance(31 * 86_400_000);
  assert.equal(await f.generate(), false);
  assert.equal(f.service.list()[0].status, 'dismissed');
  assert.match(f.service.route('/interests resume 1', f.patch).text, /Only paused/);
});

test('an in-flight generation cannot repopulate cleared interests or bypass the off switch', async t => {
  const f = fixture(t); let finish;
  const pending = f.service.refresh({ ...f.deps, infer: () => new Promise(resolve => { finish = resolve; }) });
  f.service.route('/interests clear', f.patch); finish(JSON.stringify(idea));
  assert.equal(await pending, false); assert.deepEqual(f.service.list(), []);
  f.advance(); f.service.route('/interests off', f.patch);
  assert.equal(await f.generate(), false); assert.deepEqual(f.service.context(), []);
  f.service.route('/interests on', f.patch); assert.equal(await f.generate(), true);
  f.config({ gamingMode: true }); assert.deepEqual(f.service.context(), []);
});

test('shared context inspires interests and changes invalidate an in-flight choice', async t => {
  const f = fixture(t);
  let context = { project: 'Orbit game', preferences: ['I like rhythm games'] }, complete;
  const run = f.service.refresh({ ...f.deps, sharedContext: () => context, infer: request => {
    assert.deepEqual(JSON.parse(request.messages.at(-1).content).sharedContext, context);
    return new Promise(resolve => { complete = resolve; });
  } });
  context = null;
  complete(JSON.stringify(idea));
  assert.equal(await run, false);
  assert.deepEqual(f.service.list(), []);
});

test('at most three active interests fit bounded context; continuation cannot switch domains', async t => {
  const f = fixture(t);
  for (const domain of ['worldbuilding', 'game-design', 'visual-art']) { assert.equal(await f.generate({ ...idea, domain }), true); f.advance(); }
  assert.equal(await f.generate({ ...idea, domain: 'everyday-science' }), false);
  f.advance(); assert.equal(await f.generate({ ...idea, domain: 'game-design', continuationId: 1 }), false);
  assert.equal(f.service.active().length, 3);
  assert.ok(Buffer.byteLength(JSON.stringify(f.service.context())) <= 1800);
});

test('invalid interest output cannot inject tools, unsupported topics or control characters', () => {
  assert.deepEqual(validate(idea), idea);
  for (const row of [{ ...idea, tool: 'shell' }, { ...idea, domain: 'control-the-PC' },
    { ...idea, focus: '' }, { ...idea, question: 'x\nforged' }, { ...idea, continuationId: 1.5 }]) assert.throws(() => validate(row));
});

test('Stella saves actual work and resumes the same pursuit after restarting', async t => {
  const f = fixture(t);
  await f.generate();
  const work = infer => f.service.advance({ ...f.deps, infer });
  assert.equal(await work(async () => JSON.stringify(draft)), true);
  f.restart();
  assert.match(f.service.route('/interests show 1', f.patch).text, /same bakery[\s\S]+move at dawn/);
  assert.equal(await work(async () => assert.fail('daily budget survived restart')), false);
  f.advance();
  assert.equal(await work(async request => {
    const data = JSON.parse(request.messages[1].content);
    assert.deepEqual(Object.keys(data), ['language', 'focus', 'question', 'rationale', 'previousDraft', 'nextStep', 'step']);
    assert.equal(data.previousDraft, draft.draft);
    assert.equal(data.nextStep, draft.nextStep);
    assert.equal(data.step, 2);
    return JSON.stringify({ ...draft, draft: 'The bakery moves at dawn to deliver bread to both sides of the river.' });
  }), true);
  f.advance();
  assert.equal(f.service.pending(), null);
  assert.match(f.service.route('/interests show 1', f.patch).text, /Draft 1[\s\S]+Draft 2[\s\S]+Draft complete/);
});

test('pausing or clearing a pursuit invalidates in-flight work and preserves the attempt budget', async t => {
  const f = fixture(t);
  await f.generate();
  let finish;
  const pending = f.service.advance({ ...f.deps, infer: () => new Promise(resolve => { finish = resolve; }) });
  f.service.route('/interests pause 1', f.patch);
  f.service.route('/interests resume 1', f.patch);
  finish(JSON.stringify(draft));
  assert.equal(await pending, false);
  f.advance();
  assert.equal(await f.service.advance({ ...f.deps, infer: async () => JSON.stringify(draft) }), true);
  f.service.route('/interests clear', f.patch);
  assert.equal(f.service.latest(1), undefined);
  assert.deepEqual(f.service.context(), []);
  assert.equal(await f.generate(), true);
  assert.equal(await f.service.advance({ ...f.deps, infer: async () => assert.fail('clearing bypassed budget') }), false);
});

test('a curious draft takes precedence over an untouched idea across restarts', async t => {
  const f = fixture(t);
  await f.generate();
  const work = value => f.service.advance({ ...f.deps, infer: async () => JSON.stringify(value) });
  assert.equal(await work(draft), true);
  f.advance();
  await f.generate({ ...idea, domain: 'game-design' });
  f.advance();
  f.service.route('/interests pause 1', f.patch);
  f.service.route('/interests resume 1', f.patch);
  f.restart();
  assert.equal(f.service.progress()[0].mood, 'curious');
  assert.equal(f.service.pending().interest.id, 1, 'Follow up even though the untouched idea is older');
  f.advance();
  f.service.route('/interests pause 1', f.patch);
  assert.equal(f.service.pending().interest.id, 2);
  f.service.route('/interests resume 1', f.patch);
  assert.equal(await work({ ...draft, draft: 'At dawn the bakery sails to the opposite shore.' }), true);
  assert.equal(f.service.progress()[0].mood, 'pleased');
  assert.equal(f.service.pending().interest.id, 2);
});

test('draft feedback gives a requested continuation priority and sets aside only the deferred idea', async t => {
  const f = fixture(t);
  const work = value => f.service.advance({ ...f.deps, infer: async () => JSON.stringify(value) });
  await f.generate();
  assert.equal(await work(draft), true);
  f.service.route('/interests pause 1', f.patch);
  f.advance();
  await f.generate({ ...idea, domain: 'game-design' });
  assert.equal(await work(draft), true);
  f.advance();
  f.service.route('/interests resume 1', f.patch);
  assert.equal(f.service.pending().interest.id, 2);
  assert.equal(f.service.recordFeedback(1, 2, 'continue'), false, 'Stale draft reference');
  assert.equal(f.service.recordFeedback(1, 1, 'continue'), true);
  f.restart();
  assert.equal(f.service.pending().interest.id, 1);
  assert.equal(await work({ decision: 'wait', draft: '', nextStep: '' }), false);
  assert.equal(f.service.pending().interest.id, 2, 'Priority applied to one attempt');
  assert.equal(f.service.recordFeedback(2, 1, 'later'), true);
  f.restart();
  assert.equal(f.service.pending().interest.id, 1);
  assert.deepEqual(f.service.candidates().map(row => row.id), [1]);
  assert.deepEqual(f.service.progress().map(row => row.interest_id), [1]);
  assert.deepEqual(f.service.context().map(row => row.id), [1]);
  assert.match(f.service.route('/interests show 2', f.patch).text, /Set aside for now/);
  f.advance();
  assert.equal(f.service.pending().interest.id, 2);
  f.service.route('/interests clear', f.patch);
  assert.equal(f.service.feedback(2), undefined);
});

test('collaboration revises a selected idea and only saves on request', async t => {
  const f = fixture(t);
  await f.generate({ ...idea, domain: 'music-and-rhythm', focus: 'Rhythm for a pair of toy robots' });
  await f.service.advance({ ...f.deps, infer: async () => JSON.stringify(draft) });
  const conversation = 'shared-draft-voice';
  const calls = [];
  function collaborate() {
    return new InterestCollaboration({ interests: f.service, settings: f.settings, now: f.now,
      infer: async ({ messages }) => {
        const data = JSON.parse(messages.at(-1).content); calls.push(data);
        if (data.request.startsWith('Suggest one concrete revision')) {
          return JSON.stringify({ reply: 'What if the second robot answers in a softer voice?', draft: 'An unagreed change.' });
        }
        return JSON.stringify({ reply: 'How does that beat feel?', draft: data.request.includes('pause')
          ? 'One robot taps twice. The other waits a beat, then answers.' : 'Two robots tap twice each.' });
      },
    });
  }
  let workshop = collaborate();
  assert.match((await workshop.route('Let’s build that together.', { conversation, interestId: 1 })).text, /Two robots/);
  assert.equal(f.service.jointDraft(1), undefined);
  assert.equal(await workshop.route('make them wait', { conversation: 'unrelated-session' }), null);
  assert.match((await workshop.route('Add a pause.', { conversation })).text, /waits a beat/);
  assert.equal(calls[1].currentDraft, 'Two robots tap twice each.');
  assert.equal(f.service.jointDraft(1), undefined);
  const saved = await workshop.route('Save this draft.', { conversation });
  assert.match(saved.text, /Saved our draft/);
  assert.equal(saved.mood, 'pleased');
  assert.equal((await workshop.route('Save this draft.', { conversation })).mood, undefined);
  assert.deepEqual(f.service.progress(), []);
  assert.equal(f.service.pending(), null);
  assert.match((await workshop.route('Back to chat.', { conversation })).text, /Back/);
  assert.equal(await workshop.route('More changes', { conversation }), null);
  f.restart(); workshop = collaborate();
  const reopened = { conversation: 'after-restart' };
  const suggestion = await workshop.route('/interests build 1', reopened);
  assert.equal(suggestion.mood, 'curious');
  assert.match(suggestion.text, /answers in a softer voice/);
  assert.doesNotMatch(suggestion.text, /An unagreed change/);
  assert.match((await workshop.route('Save this draft.', reopened)).text, /already saved/);
  assert.match(f.service.jointDraft(1).draft, /waits a beat/);
  assert.match(f.service.route('/interests show 1', f.patch).text, /Saved together/);
  f.service.route('/interests clear', f.patch);
  assert.equal(f.service.jointDraft(1), undefined);
});

test('saved creative next steps survive restart and a spoken choice guides the next draft turn', async t => {
  const f = fixture(t);
  const robots = { ...idea, domain: 'music-and-rhythm', focus: 'Rhythm for a pair of toy robots' };
  const scene = { ...idea, focus: 'A lighthouse that lends out beams' };
  const calls = [];
  const create = () => new InterestCollaboration({ interests: f.service, settings: f.settings, now: f.now,
    infer: async ({ messages }) => {
      const data = JSON.parse(messages.at(-1).content); calls.push(data);
      return JSON.stringify({ reply: 'We can try that.', draft: data.currentDraft || `A first draft for ${data.idea.focus}.` });
    },
  });
  const first = { conversation: 'first-conversation' };
  let workshop = create();
  await f.generate(robots);
  await workshop.route('/interests build 1', first);
  assert.match((await workshop.route('Next time, let’s add a clapping bridge.', first)).text, /marked that/);
  assert.equal(f.service.jointDraft(1), undefined);
  assert.match((await workshop.route('Save this draft.', first)).text, /Saved our draft and next step/);

  f.advance();
  await f.generate(scene);
  await workshop.route('/interests build 2', first);
  await workshop.route('Save this draft, and next time let’s add a storm.', first);
  assert.equal(f.service.jointDraft(2).next_step, "let's add a storm");
  assert.match(f.service.route('/interests show 2', f.patch).text, /agreed next step\nlet's add a storm/);

  f.restart(); workshop = create();
  const next = { conversation: 'second-conversation' };
  assert.match((await workshop.route('Where did we leave off?', { ...next, projectSelected: () => true })).text, /selected project/);
  const beforeRecap = calls.length;
  const choices = await workshop.route('Where did we leave off?', next);
  assert.match(choices.text, /Which draft[\s\S]+1. A lighthouse[\s\S]+2. Rhythm/);
  assert.equal(await workshop.route('The second one.', { conversation: 'unrelated-session' }), null);
  const recap = await workshop.route('The second one.', next);
  assert.match(recap.text, /Rhythm for a pair of toy robots[\s\S]+clapping bridge/);
  assert.equal(calls.length, beforeRecap, 'Recap should only read the saved state');

  const continued = await workshop.route('Let’s keep working on our draft.', next);
  assert.match(continued.text, /clapping bridge/);
  assert.equal(continued.mood, 'curious');
  assert.equal(calls.at(-1).nextStep, "let's add a clapping bridge");
  await workshop.route('Next time, try a slower beat.', next);
  await workshop.route('Let’s keep working on our draft.', next);
  assert.equal(calls.at(-1).nextStep, 'try a slower beat', 'Continuing in the same session keeps unsaved work');
  assert.equal(f.service.jointDraft(1).next_step, "let's add a clapping bridge");
  await workshop.route('Clear the next step.', next);
  await workshop.route('Save this draft.', next);
  assert.equal(f.service.jointDraft(1).next_step, '');
});

test('during collaboration, busy defers timing while not now sets the idea aside', async t => {
  const f = fixture(t);
  await f.generate();
  let calls = 0, busy = 0;
  const workshop = new InterestCollaboration({ interests: f.service, settings: f.settings, now: f.now,
    infer: async () => {
      calls++;
      return JSON.stringify({ reply: 'Shall we try that?', draft: 'A folding bridge.' });
    },
  });
  const turn = { conversation: 'busy-draft-session', onBusy: () => busy++ };
  await workshop.route('/interests build 1', turn);
  await workshop.route('I’m busy.', turn);
  assert.equal(busy, 1);
  assert.equal(f.service.feedback(1), undefined);
  assert.equal(await workshop.route('What time is it?', turn), null);
  await workshop.route('Let’s keep working on our draft.', turn);
  await workshop.route('Not now.', turn);
  assert.equal(busy, 1);
  assert.equal(calls, 2);
  assert.equal(f.service.jointDraft(1), undefined);
  f.restart();
  assert.equal(f.service.feedback(1).choice, 'later');
  assert.equal(f.service.pending(), null);
  f.advance();
  assert.equal(f.service.pending().interest.id, 1);
});

test('shared drafts from before next-step storage stay readable', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE companion_joint_drafts (interest_id INTEGER PRIMARY KEY, draft TEXT NOT NULL, saved_at INTEGER NOT NULL);
      INSERT INTO companion_joint_drafts VALUES (1,'An old draft',2);`);
    const service = new CompanionInterests({ db, settings: () => ({}) });
    assert.equal(service.jointDraft(1).draft, 'An old draft');
    assert.equal(service.jointDraft(1).next_step, '');
  } finally { db.close(); }
});
