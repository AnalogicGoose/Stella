# Stella's Mind — Slice 2a (Curiosity) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Stella curious about the owner first: she knows what he is doing (subjects and titles), reliably asks when he comes back or surfaces from a show or game, tracks what she does not know, turns answers into knowledge, and brings that knowledge into her normal chat.

**Architecture:** This builds on slice 1's `src/main/mind*.js`. A new pure module `mind-moments.js` tracks sessions and decides moments. `MindStore` gains `gaps` and `state` tables and a `session` event kind. The thinker gains gaps and an owner-first prompt. `Mind` wires moments, gaps, answers, corrections and the new caps and backoffs together. `main.js` feeds subjects and titles, gives the mind its own Codex client, and adds `whatStellaKnows` to the chat context.

**Tech Stack:** Electron 44 main process, Node ≥ 22.13, `node:sqlite`, `node:test`; local Ollama `qwen3.5:9b` / `nomic-embed-text`.

**Spec:** `docs/superpowers/specs/2026-12-03-stella-curiosity-design.md` (parent: `2026-12-01-stella-mind-design.md`).

## Global Constraints

- No new npm dependencies. CommonJS, `'use strict'`, flat `src/main/`, flat `tests/*.test.js`.
- Full window titles may be stored (owner's decision, 2026-12-03), but only when `contextTitles` is on. Activity is recorded only when `contextForeground` is on. The mind requires `memoryEnabled`.
- Titles from banking sites, password managers and private or incognito browser windows are never stored. Those events keep the category only.
- Moment values: back after ≥ 20 min away → 0.75; ≥ 6 h away or the first return after 04:00 local → 0.7; surfaced from a video or game session ≥ 20 min → 0.6; new subject → 0.5 (at most once per hour); working on Stella → 0.45. Absences under 20 min create no moment. Only the highest moment fires at a time.
- Her own interests: value 0.3. At most 1 of her last 5 spoken lines may be about her own interests; that count is persisted.
- Gaps: a question is ≤ 160 chars. Status is `open | asked | answered | dropped`. Ignored once → back to `open`; ignored twice → `dropped`. "Later" → `open` with no penalty. One gap or moment per line.
- `whatStellaKnows` cap: 1500 bytes, separate from `promptBudget`. Trim beliefs first, then gaps. Include the current subject/session, the top 15 beliefs (with told or inferred), open gaps ("ask at most one, and only if it fits the conversation") and suppressed labels ("never bring these up").
- Compose failure backoff (both models failed, not a decline): per candidate, 3 min doubling to 30 min, reset on a successful compose.
- `awaySince` is persisted in the store. "First return of the day" means the first return after 04:00 local time.
- Never speak during fullscreen, Gaming mode, voice or chat (unchanged). Never speak about a video or game session while it is running.
- Code, comments and commits are neutral, professional English.

## Review Focus

1. App restart during an absence → the return moment still fires after restart, because `awaySince` is persisted (Task 5 test).
2. First run after upgrade with old `{app, category}` events → no burst of new-subject moments; at most one per hour (Task 5 test).
3. `contextTitles` off → no title is stored and the subject falls back to the app name (Task 1 + Task 7 tests).
4. Private or incognito window, or a bank site → the title is never stored, even with titles on (Task 1 test).
5. He ignores a gap question twice → it is dropped and never asked again (Task 6 test).

---

## File structure

| File | Change |
|---|---|
| `src/main/mind-activity.js` | + `describeActivity(app, title, {titles})` → `{category, subject, title}`; terminal/AI categories; sensitive guard |
| `src/main/mind-store.js` | + `session` event kind; `gaps` table + methods; `state` key/value table |
| `src/main/mind-moments.js` | new: `Sessions` tracker + `pickMoment(...)` |
| `src/main/mind-reactions.js` | + `correction` reaction class |
| `src/main/mind-thinker.js` | + `gaps` in schema/output; owner-first prompt; inputs: current session, open gaps, project inquiries |
| `src/main/mind.js` | moments, sessions, gaps lifecycle, answers, corrections, own-interest cap, failure backoff, `knowledge()` |
| `src/main/main.js` | subject/title feed incl. Gaming mode; own Codex client for the mind; `whatStellaKnows` in `currentContext` |
| `docs/MIND.md` | updated |

---

### Task 1: Subjects and titles

**Files:** Modify `src/main/mind-activity.js`; Test `tests/mind-activity.test.js`

**Interfaces:**
- Produces:
  - `describeActivity(app: string, title?: string, { titles = true } = {}): { category, subject: string|null, title: string|null }`
  - `activityCategory(app, title)` is kept (Task 7's callers move to `describeActivity`)
  - `isSensitiveTitle(app, title): boolean`

Rules:
- Terminals (`windowsterminal`, `wt`, `powershell`, `pwsh`, `cmd`, `conhost`) → `coding`. `chatgpt`, `claude` → `chat`.
- `subject` comes from known title formats:
  - VS Code / Cursor `"<file> - <folder> - Visual Studio Code"` → folder.
  - A terminal title containing a path → its last folder.
  - Browser `"<page> - <site> - Mozilla Firefox|Google Chrome|Microsoft Edge"` → for known video sites (Crunchyroll, YouTube, Netflix, Twitch), the show or video name before ` - Episode`/` | `; otherwise the site.
  - Anything else → the cleaned title (app suffix stripped, ≤ 80 chars), or the app name when there is no title.
- `title` is returned (≤ 200 chars) only when `titles` is true and the title is not sensitive. Sensitive means: the app is a password manager (`1password`, `bitwarden`, `keepass*`, `lastpass`), the title contains `InPrivate`, `Incognito` or `Private Browsing`, or the title names a bank or payment site (`bank`, `banco`, `paypal`, `revolut`, `wise`, `bbva`, `santander`, `nubank`, `mercado pago`). Sensitive titles also yield `subject: null`.

- [ ] **Step 1: Write failing tests**
```js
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
```
- [ ] **Step 2: Run** `node --test tests/mind-activity.test.js` → FAIL (`describeActivity is not a function`).
- [ ] **Step 3: Implement** in `mind-activity.js`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(mind): describe activity with subjects and titles`

---

### Task 2: Store — sessions, gaps, state

**Files:** Modify `src/main/mind-store.js`; Test `tests/mind-store.test.js`

**Interfaces:**
- Produces:
  - `EVENT_KINDS` adds `'session'` (data `{subject, category, start, end, durationMs}`)
  - `gap({ question, subject = null, value, source }): Gap` — upsert by normalized question (lowercase, collapse whitespace). Re-upserting a `dropped` or `answered` gap returns it unchanged.
  - `Gap = { id, question, subject, value, source, status, askedCount, createdAt, askedAt, answeredAt }`
  - `gaps({ status } = {}): Gap[]` (newest first)
  - `setGap(id, status: 'open'|'asked'|'answered'|'dropped'): Gap|null` — `asked` increments `askedCount` and sets `askedAt`; `answered` sets `answeredAt`
  - `getState(key): any|null`, `setState(key, value): void` (JSON value)
  - `clear()` also clears `gaps` and `state`

- [ ] **Step 1: Write failing tests**
```js
test('gap upsert, ask, answer; dropped gaps stay dropped', () => {
  const s = new MindStore({ file: ':memory:' });
  const g = s.gap({ question: 'What anime is that?', subject: 'Frieren', value: 0.5, source: 'moment' });
  assert.equal(s.gap({ question: '  what anime is   THAT? ', value: 0.9, source: 'thinker' }).id, g.id);
  assert.equal(s.setGap(g.id, 'asked').askedCount, 1);
  s.setGap(g.id, 'dropped');
  assert.equal(s.gap({ question: 'What anime is that?', value: 1, source: 'thinker' }).status, 'dropped');
  assert.equal(s.gaps({ status: 'open' }).length, 0);
});
test('state survives reopening and clear wipes it', t => { /* setState('awaySince', 123) → reopen file → getState === 123 → clear() → null */ });
test('session events are accepted', () => { const s = new MindStore({ file: ':memory:' });
  s.record('session', { subject: 'Frieren', category: 'video', start: 1, end: 2, durationMs: 1 });
  assert.equal(s.events({ kind: 'session' }).length, 1); });
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `node --test tests/mind-store.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(mind): store sessions, gaps and state`

---

### Task 3: Sessions and moments (pure logic)

**Files:** Create `src/main/mind-moments.js`; Test `tests/mind-moments.test.js`

**Interfaces:**
- Produces:
  - `class Sessions { constructor({ now = Date.now }) }`
    - `activity({ subject, category }): Session|null` — returns the session it closed (subject changed), else null
    - `pause(at: number): Session|null` — closes the open session, ending at `at` (idle or lock start)
    - `current(): { subject, category, start }|null`
    - `Session = { subject, category, start, end, durationMs }`
  - `pickMoment(input): Moment|null` where `input = { kind: 'return', awayMs, at, lastReturnAt } | { kind: 'surfaced', session } | { kind: 'subject', subject, known: boolean, lastNewSubjectAt, at } | { kind: 'working', subject, project }`, and `Moment = { type, value, key, question, facts }`
    - `return`: `awayMs < 20 min` → null; `awayMs ≥ 6 h` or first return after 04:00 local (no `lastReturnAt` since today's 04:00) → `{type:'long-return', value:0.7}`; else `{type:'return', value:0.75}`; `facts = { awayMs, at }`
    - `surfaced`: session category `video|gaming` and `durationMs ≥ 20 min` → `{type:'surfaced', value:0.6, facts:{subject, durationMs}}`
    - `subject`: `!known` and `at - lastNewSubjectAt ≥ 1 h` → `{type:'new-subject', value:0.5}`
    - `working`: subject equals `project` case-insensitively, or `project` is empty and subject is `stella` → `{type:'working', value:0.45}`
    - `key` is `moment:<type>:<subject or local date>`; `question` is a short English intent (e.g. "Where was he and how did it go?") that the line composer words freely
  - `strongest(moments: Moment[]): Moment|null` — the highest value; ties go to the first

- [ ] **Step 1: Write failing tests**
```js
const H = 3_600_000, M = 60_000;
test('short absence is nothing, 2 h is a return', () => {
  assert.equal(pickMoment({ kind: 'return', awayMs: 19 * M, at: Date.UTC(2026, 11, 3, 15), lastReturnAt: Date.UTC(2026, 11, 3, 14) }), null);
  const m = pickMoment({ kind: 'return', awayMs: 2 * H, at: Date.UTC(2026, 11, 3, 15), lastReturnAt: Date.UTC(2026, 11, 3, 10) });
  assert.equal(m.type, 'return'); assert.equal(m.value, 0.75); });
test('7 h away is a long return', () => assert.equal(pickMoment({ kind: 'return', awayMs: 7 * H, at: Date.now(), lastReturnAt: Date.now() - 8 * H }).type, 'long-return'));
test('first return after 04:00 local is a long return', () => {
  const today4 = new Date(); today4.setHours(4, 0, 0, 0);
  assert.equal(pickMoment({ kind: 'return', awayMs: 30 * M, at: today4.getTime() + 5 * H, lastReturnAt: today4.getTime() - H }).type, 'long-return'); });
test('a 45-minute video session surfaces; a 10-minute one does not', () => {
  assert.equal(pickMoment({ kind: 'surfaced', session: { subject: 'Frieren', category: 'video', durationMs: 45 * M } }).value, 0.6);
  assert.equal(pickMoment({ kind: 'surfaced', session: { subject: 'x', category: 'video', durationMs: 10 * M } }), null); });
test('new subject at most once per hour', () => {
  assert.equal(pickMoment({ kind: 'subject', subject: 'Hades', known: false, lastNewSubjectAt: 0, at: H }).type, 'new-subject');
  assert.equal(pickMoment({ kind: 'subject', subject: 'Hades', known: false, lastNewSubjectAt: H - 10 * M, at: H }), null); });
test('working on Stella', () => assert.equal(pickMoment({ kind: 'working', subject: 'Stella', project: '' }).type, 'working'));
test('sessions close on subject change and pause', () => {
  let now = 0; const s = new Sessions({ now: () => now });
  s.activity({ subject: 'Frieren', category: 'video' }); now = 45 * M;
  const closed = s.activity({ subject: 'Stella', category: 'coding' });
  assert.deepEqual(closed, { subject: 'Frieren', category: 'video', start: 0, end: 45 * M, durationMs: 45 * M });
  now = 50 * M; assert.equal(s.pause(48 * M).durationMs, 3 * M); assert.equal(s.current(), null); });
test('strongest picks the highest value', () => assert.equal(strongest([{ value: 0.5 }, { value: 0.75 }, { value: 0.6 }]).value, 0.75));
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `node --test tests/mind-moments.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(mind): sessions and moments`

---

### Task 4: Thinker — gaps and owner first; correction reaction

**Files:** Modify `src/main/mind-thinker.js`, `src/main/mind-reactions.js`; Test `tests/mind-thinker.test.js`, `tests/mind-reactions.test.js`

**Interfaces:**
- Produces:
  - `THOUGHT_SCHEMA` / `validate` add `gaps: [{ question ≤160, subject ≤80 or "", value 0..1 }]` (≤ 3). The output is `{ candidates, beliefs, gaps }`.
  - `Thinker` constructor adds `context = () => ({})`. `prompt()` adds `now: context().session` (current subject/category/start), `openGaps` (≤ 10 open/asked gap questions from the store) and `projectQuestions: context().inquiries` (≤ 5 `{question, subject}`).
  - `SYSTEM` prompt adds, verbatim: "Your first interest is the owner: what he is doing, what he likes, what you do not know about him yet. Your own interests come last. Ask about gaps one at a time and react to his answers before asking more. When an answer arrives (trigger 'answer'), record what he told you as told beliefs."
  - `classifyReaction` / `standaloneReaction` may return `'correction'` for "that's wrong", "that's not true", "not quite", "eso no es cierto", "no es así", "te equivocas" (anchored, ≤ 6 words, accent-insensitive, checked before engaged/short and after dismissed).

- [ ] **Step 1: Write failing tests**
```js
test('gaps are validated and returned', () => {
  const v = validate({ candidates: [], beliefs: [], gaps: [{ question: 'What game is he playing?', subject: '', value: 0.6 }] });
  assert.equal(v.gaps[0].question, 'What game is he playing?'); });
test('a thought without gaps is invalid', () => assert.throws(() => validate({ candidates: [], beliefs: [] })));
test('prompt carries session, open gaps and project questions', async () => { /* store with one open gap; context returns { session:{subject:'Frieren'}, inquiries:[{question:'Why did the build fail?', subject:'Stella'}] } → parsed prompt has now.subject 'Frieren', openGaps length 1, projectQuestions length 1 */ });
test('system prompt puts the owner first', () => assert.match(SYSTEM, /Your first interest is the owner/));
for (const t of ["that's wrong", 'eso no es cierto', 'No es así', 'te equivocas'])
  test(`correction: ${t}`, async () => assert.equal(await classifyReaction({ text: t, latencyMs: 1, embedFn: async () => null }), 'correction'));
test('dismissal still wins over correction', async () => assert.equal(await classifyReaction({ text: 'forget that', latencyMs: 1, embedFn: async () => null }), 'dismissed'));
```
(Export `SYSTEM` from `mind-thinker.js` for the test.)
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** both files → PASS.
- [ ] **Step 5: Commit** `feat(mind): owner-first thinking with knowledge gaps and corrections`

---

### Task 5: Mind — subjects, sessions, moments, persisted absence

**Files:** Modify `src/main/mind.js`; Test `tests/mind.test.js`

**Interfaces:**
- Consumes: Tasks 1–3 (`describeActivity` output shape, `Sessions`, `pickMoment`, `strongest`, store `gap`/`getState`/`setState`/`session` events).
- Produces (`Mind`):
  - `observe('activity', { app, category, subject, title })` stores all four (`title` only if non-null). Triggers the thinker and records the event on a **subject** change, not only a category change.
  - Constructor dep `project = () => ''` (the selected project name).
  - On each activity subject change: `Sessions.activity` → a closed session is recorded as a `session` event (if ≥ 1 min). Then moments are computed for: the closed session (`surfaced`), the new subject (`subject`, `known` = any earlier activity event with that subject), and `working`.
  - On `observeIdle` going away and on lock/suspend: `Sessions.pause(awayStart)`. `awaySince` is written via `setState('awaySince')` and read back in the constructor. On return: a `return` moment with `lastReturnAt` from `getState('lastReturnAt')`, then `setState('lastReturnAt', now)`.
  - `observeSession(event)` also handles `'lock-screen'` and `'suspend'`: it sets `awaySince` (if not set) and pauses the session.
  - Moments fired together are reduced with `strongest`. The chosen moment is admitted with `admit({ key: moment.key, kind: 'question', urgeKind: 'question', label: moment.question, content: JSON.stringify(moment.facts), value: moment.value, source: 'moment', data: { moment } })` and also creates a gap (`store.gap({ question: moment.question, subject, value, source: 'moment' })`, with its id in `data.gapId`).
  - While a `video` or `gaming` session is current, a candidate whose topic or data subject equals that session's subject is not spoken (it stays in the urge).
  - `lastNewSubjectAt` is persisted in state.

- [ ] **Step 1: Write failing tests** (extend the slice 1 fixture: inject `now`, an in-memory store, a fake thinker and composers)
```js
test('back after 2 h away: she asks, without any thought', async t => {
  /* observeIdle(400) at T, observeIdle(2) at T+2h → run() → notifications.length === 1; compose candidate kind 'question', facts.awayMs ≈ 2h */ });
test('restart during an absence still produces the return moment', async t => {
  /* mind A: observeIdle(400) → new Mind on the same store file → observeIdle(2) two hours later → return moment admitted */ });
test('surfacing from a 45-minute episode asks how it was, never during it', async t => {
  /* activity Frieren/video at 0 → run() at 30 min: no line about Frieren → activity Stella/coding at 45 min → run() → line candidate facts.subject === 'Frieren' */ });
test('old events without subjects do not cause a burst', async t => {
  /* store pre-filled with 20 {app,category} events → three new subjects within 10 min → at most one new-subject moment admitted */ });
test('several moments at once: only the strongest becomes a candidate', async t => {
  /* return 2h + surfaced session at the same tick → urge has the return moment (0.75) only */ });
test('subject change, not only category change, triggers the thinker', () => { /* Frieren video → Dandadan video → thinker.pending has 'activity' */ });
```
Each body asserts exactly what its comment states; write them out in full.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `node --test tests/mind.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(mind): curiosity moments from absences, sessions and subjects`

---

### Task 6: Mind — gaps, answers, corrections, priorities, backoff

**Files:** Modify `src/main/mind.js`; Test `tests/mind.test.js`

**Interfaces:**
- Consumes: Task 2 gap methods, Task 4 thought `gaps` and the `'correction'` reaction.
- Produces (`Mind`):
  - `absorb` stores thought gaps (`source: 'thinker'`) and admits each open gap as a candidate (`key: gap:<id>`, kind `question`, value = gap value, `data.gapId`).
  - When a line with `data.gapId` is spoken: `setGap(id, 'asked')`. `lastRaised` gains `gapId`, `subject` and `beliefIds` (ids of beliefs given to the composer, below).
  - Reply handling (`respond`, matched `replyTo` only):
    - `engaged` or `short` with a `gapId` → `setGap(id, 'answered')`. The thinker is triggered with `('answer', { question, answer: text, subject })`, and a `told` event is recorded as `{ text, about, subject, from, to }`, where `about` is `'absence'` for return moments (`from`/`to` = the away period), `'session'` for surfaced moments, and `'other'` otherwise.
    - `later` → gap back to `open`.
    - `correction` → `forgetBelief` for each id in `lastRaised.beliefIds`, trigger the thinker with `('answer', { correction: text })`, and reply "Got it, I had that wrong." / "Entendido, me equivoqué." with `handled: true`.
    - `dismissed` → in addition to slice 1's behaviour, the gap is set to `dropped`.
  - `settleIgnored` with a `gapId`: the first ignore → `open`; when `askedCount ≥ 2` → `dropped`.
  - Follow-ups: when admitting a moment whose subject (or, for returns, the same local hour ±1 on the same weekday) matches told beliefs (`data.subject` or text containing the subject), up to 2 such beliefs are passed to the composer as `known` and their ids are remembered as `beliefIds`. `composeLine`'s candidate gains `known: string[]`. The composer system text gains: "If known facts are given, you may build on them as a guess, never as a certainty."
  - Own interests: `SOURCE_VALUE.interest` = 0.3, and thinker candidates whose topic matches an `interest:*` topic (relatedness ≥ 0.9) also get 0.3. `run()` skips (without dropping) an interest-sourced pick when 1 of the last 5 spoken lines (persisted `state.lastLines`, `[{at, own:boolean}]`) was own-interest.
  - Grounded inquiries: `feedSources` feeds every `open` inquiry, whatever its `next_step`. `main.js` (Task 7) also passes them to the thinker context.
  - Failure backoff: when `composeLine` returns null (both failed), set `failBackoff[topicId] = { until, ms }` with `ms` = 3 min, doubling up to 30 min. Skip the pick while backed off; reset on a successful compose.

- [ ] **Step 1: Write failing tests**
```js
test('a gap is asked once, answered, and becomes a told absence event', async t => {
  /* return moment → line → respond('I was at the gym, legs are dead', replyTo) → gap status 'answered'; told event about 'absence' with from/to; thinker.pending has 'answer' */ });
test('ignored twice drops the gap', async t => { /* ask → 10 min silence → run → status open → ask again → 10 min → run → 'dropped'; never offered again */ });
test('"eso no es cierto" forgets the beliefs her line used', async t => {
  /* told belief 'Goes to the gym after class' (subject gym) → return at the same hour next week → line uses it → respond('eso no es cierto', replyTo) → belief gone; reply 'Entendido, me equivoqué.' */ });
test('own interests are capped to 1 in 5 lines', async t => { /* interest + 5 owner moments over time → at most one interest line among the last 5 */ });
test('compose failure backs off 3 min then 6 min, and resets on success', async t => {});
test('an open inquiry with next_step wait is fed', async t => {});
test('"olvídate de eso" replying to her line dismisses the topic and drops its gap', async t => {}); // live-check gap from 2026-12-03
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (and the `known` support in `mind-voice.js`). **Step 4: Run** `node --test tests/mind.test.js tests/mind-voice.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(mind): gaps, answers, corrections and owner-first priorities`

---

### Task 7: Wiring — subjects in, knowledge out, own Codex client

**Files:** Modify `src/main/mind.js` (`knowledge()`), `src/main/main.js`; Test `tests/mind.test.js`, `tests/mind-wiring.test.js`

**Interfaces:**
- Produces:
  - `Mind.knowledge({ maxBytes = 1500 } = {}): { now, beliefs, gaps, avoid } | null` — null unless enabled and `memoryRecall` is on. `now` = the current session `{subject, category, sinceMin}`; `beliefs` = the top 15 `{text, how: 'told'|'inferred'}`; `gaps` = open questions with a note string "ask at most one, and only if it fits the conversation"; `avoid` = suppressed labels with a note "never bring these up". Trim beliefs (lowest first), then gaps, until `Buffer.byteLength(JSON.stringify(result)) ≤ maxBytes`.
- `main.js`:
  - `observeActivity` uses `describeActivity(app, title, { titles: p.contextTitles })` and calls `autonomy.observe('activity', {app, category, subject, title})` when the **subject** changes. In Gaming mode, where `pcContext.snapshot` is unavailable, it reads the foreground app and title through `native-windows.js` `context()` (the same native read `pc-context` uses), under the same `contextForeground`/`contextTitles` gates, and never speaks.
  - Pass `project: () => goals().projects.selected()?.name || ''` to `Mind`.
  - Pass the thinker `context: () => ({ session: autonomy.sessions.current(), inquiries: curiosity.list(20).filter(r => r.status === 'open').slice(0, 5).map(r => ({ question: r.question, subject: r.subject })) })` (guard for `autonomy` not yet constructed).
  - `currentContext` adds `whatStellaKnows: autonomy?.knowledge()` when non-null.
  - The mind gets its own Codex client: `const mindBrain = new CodexBrain({...same options as cognitiveBrain, cwd: path.join(app.getPath('temp'), 'stella-codex-mind')})` and `mindCodex(request, signal)`, mirroring `inferCognitive` on `mindBrain`. `Mind`'s `codex` becomes `mindCodex`. `mindBrain` is cancelled in `before-quit`.
  - `powerMonitor` `lock-screen`/`suspend` events call `autonomy.observeSession(event)` (unlock/resume already do).

- [ ] **Step 1: Write failing tests**
```js
test('knowledge stays within 1500 bytes and trims beliefs first', () => { /* 60 long beliefs + 5 gaps → bytes ≤ 1500, gaps.length 5, beliefs.length < 15 */ });
test('knowledge is null with recall off', () => {});
test('knowledge marks suppressed labels as avoid', () => {});
test('main.js wiring', () => { const src = fs.readFileSync(MAIN, 'utf8');
  for (const s of ['describeActivity(', 'whatStellaKnows', 'stella-codex-mind', 'mindCodex', "observeSession(event)"]) assert.ok(src.includes(s), s); });
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → all pass; `npm run test:desktop` → PASS (a "Codex is working" flake is pre-existing).
- [ ] **Step 5: Live check notes:** write the owner live-check steps (come back after ≥ 20 min; watch a show ≥ 20 min, then switch; open the Stella repo; ask "what do you know about me?"; check that a normal chat question shows she knows the current subject) into the task report.
- [ ] **Step 6: Commit** `feat(mind): feed subjects in and share what she knows with chat`

---

### Task 8: Docs

**Files:** Modify `docs/MIND.md`, `src/main/capabilities.js` (`autonomy` status)

- [ ] **Step 1:** Update `docs/MIND.md`:
  - What she now records: titles (under the Titles switch) and the sensitive-title guard list.
  - Moments and their thresholds, and that she asks after sessions, not during them.
  - Gaps, and how answers become knowledge.
  - Corrections ("that's wrong" / "eso no es cierto").
  - What chat now knows (`whatStellaKnows`).
  - The own-interest cap; the inquiries change; the separate Codex client; the failure backoff.
  - Update "What slice 1 does not do yet" to the remaining gaps: the rhythm network (2b), the control-room view, and the evolving self.
- [ ] **Step 2:** `npm test` → PASS.
- [ ] **Step 3: Commit** `docs(mind): document curiosity`
