# Stella's Mind — Slice 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Stella's timer-driven check-ins with a persistent local mind that records her life with the owner, thinks on local qwen when something happens, speaks when her urge to talk is strong enough, and learns from every reaction — including a "drop it / forget that" that always sticks.

**Architecture:** New flat modules `src/main/mind-*.js` around one orchestrator class `Mind` that exposes the same surface `main.js` already calls on `autonomy` (`run`, `respond`, `explain`, `touch`, `defer`, `observeIdle`, `status`, `enabled`, `canRun`, `cancel`, `close`, `busy`, `done`, `state.lastInquiry`), so wiring changes stay small. State lives in a new `mind.sqlite`. Private thinking and reaction embeddings use the local Ollama server (`qwen3.5:9b`, `nomic-embed-text`); spoken lines use Codex (`inferCognitive`) with qwen fallback.

**Tech Stack:** Electron 44 main process, Node ≥ 22.13, `node:sqlite`, `node:test`, Ollama HTTP API via `src/main/ollama.js` + `src/main/ollama-runtime.js`.

**Spec:** `docs/superpowers/specs/2026-12-01-stella-mind-design.md` (slice 1 = "Mind + reactions + spontaneous talk").

## Global Constraints

- No new npm dependencies.
- Mind runs only when `permissions(cfg.privacy).memoryEnabled` is true; activity categories also need `contextForeground`; window titles are used only to derive a category and only with `contextTitles`; titles are never stored.
- Never store transcripts, page bodies or titles in `mind.sqlite`; events hold compact structured data only.
- Event retention: 120 days; `/memory delete-all` also clears the mind.
- Private thinking never calls Codex. Spoken lines: Codex first; if Codex fails or is unavailable, compose with local `qwen3.5:9b` (owner's choice, 2026-12-01).
- No fixed talk cadence. Only guard: she does not start a new line within 45 s of her previous one.
- She never speaks during fullscreen, Gaming mode, an active voice/text conversation, or a locked/suspended session (existing `checkInBlock()`); recording and learning continue during fullscreen and Gaming mode.
- Thinking is paused while voice is busy (listening, transcribing, speaking) and during fullscreen/Gaming mode; at most one thought in flight, at least 60 s between thoughts.
- Dismissal: immediate, no confirmation dialog, permanent until restored with `/mind restore <id>`; spread only to topics with embedding cosine ≥ 0.9.
- Persona text comes from `CHARACTER_VOICE` in `src/main/personality.js`; do not edit it.
- Code, comments, commits: neutral professional English.

## Review Focus

1. Ollama missing or not running → mind still records events and still speaks from existing candidate sources via Codex; thinking and embeddings are skipped without errors (Task 4, Task 6 tests).
2. Codex and qwen both failing → candidate stays in the urge, nothing is said, no exception escapes `run()` (Task 5 test).
3. Dismissal said in Spanish or inside a longer sentence ("ugh, stop bringing up that market thing") → classified `dismissed` (Task 3 test).
4. Restart after a dismissal → topic stays suppressed and is never offered again (Task 1 + Task 6 tests).
5. App switching every few seconds → triggers coalesce; no more than one thought per 60 s (Task 4 test).

---

## File structure

| File | Responsibility |
|---|---|
| `src/main/mind-store.js` | `MindStore`: SQLite schema, events, topics, beliefs, suppression, retention, clear |
| `src/main/mind-embed.js` | `embed(text)` via Ollama `/api/embed`, `cosine(a,b)`, token-overlap fallback |
| `src/main/mind-reactions.js` | `classifyReaction(...)` → engaged / short / ignored / later / dismissed |
| `src/main/mind-urge.js` | `Urge`: candidate pull, decay, threshold, 45 s guard |
| `src/main/mind-thinker.js` | `Thinker`: event-triggered private thoughts on local qwen, coalescing, pausing |
| `src/main/mind-voice.js` | `composeLine(...)`: Codex then qwen fallback |
| `src/main/mind-activity.js` | `activityCategory(app, title)` |
| `src/main/mind.js` | `Mind`: orchestrator with the `autonomy` surface |
| `src/main/main.js` | swap `ProactiveConversation` → `Mind`, feed events, remove reflection + initiative trial |
| delete | `proactive-conversation.js`, `cognitive-reflection.js`, `initiative-trial.js` and their tests |
| `docs/MIND.md` | user-facing guide |

---

### Task 1: Mind store

**Files:**
- Create: `src/main/mind-store.js`
- Test: `tests/mind-store.test.js`

**Interfaces:**
- Produces:
  - `class MindStore { constructor({ file, now = Date.now }) }` (`file` may be `':memory:'`)
  - `record(kind: string, data: object): number` — kinds: `presence`, `activity`, `talk`, `told`
  - `events({ since?: number, kind?: string, limit?: number }): Array<{id, at, kind, data}>`
  - `topic({ key, kind, label, embedding? }): Topic` — upsert by `key`; `kind` ∈ `interest|habit|question|project|share|want|activity`; `Topic = {id, key, kind, label, embedding: number[]|null, weight, suppressed, suppressedAt, origin, lastRaised, raisedCount}`
  - `topics({ includeSuppressed = false }): Topic[]`
  - `adjust(topicId: number, delta: number): Topic` — weight clamped to [0.05, 3], default 1
  - `raised(topicId: number): void`
  - `suppress(topicId: number, origin: number|null): void` (`origin` = topic that caused a spread)
  - `restore(topicId: number): boolean` — also restores topics whose `origin` is this id
  - `belief({ text, data, confidence, source }): Belief`, `beliefs(): Belief[]`, `forgetBelief(id): boolean` (marks `deleted=1`, never re-created from the same `text`)
  - `prune(): number` — deletes events older than 120 days
  - `clear(): void`, `close(): void`

- [ ] **Step 1: Write the failing tests**

```js
test('topics upsert by key and keep weight within bounds', () => {
  const s = new MindStore({ file: ':memory:' });
  const a = s.topic({ key: 'interest:1', kind: 'interest', label: 'night market' });
  assert.equal(s.topic({ key: 'interest:1', kind: 'interest', label: 'night market' }).id, a.id);
  assert.equal(a.weight, 1);
  assert.equal(s.adjust(a.id, 10).weight, 3);
  assert.equal(s.adjust(a.id, -10).weight, 0.05);
});
test('suppression survives reopening and restore undoes spread', t => {
  const file = path.join(t.tmpdir ?? os.tmpdir(), `mind-${process.pid}-${Date.now()}.sqlite`);
  let s = new MindStore({ file });
  const a = s.topic({ key: 'k1', kind: 'interest', label: 'night market' });
  const b = s.topic({ key: 'k2', kind: 'share', label: 'memory market' });
  s.suppress(a.id, null); s.suppress(b.id, a.id); s.close();
  s = new MindStore({ file });
  assert.deepEqual(s.topics().map(x => x.id), []);
  assert.equal(s.restore(a.id), true);
  assert.equal(s.topics().length, 2);
  s.close(); fs.rmSync(file, { force: true });
});
test('prune drops events older than 120 days', () => {
  let now = 200 * 86_400_000;
  const s = new MindStore({ file: ':memory:', now: () => now });
  s.record('presence', { state: 'return' });
  now += 121 * 86_400_000;
  s.record('presence', { state: 'away' });
  assert.equal(s.prune(), 1);
  assert.equal(s.events({}).length, 1);
});
test('a forgotten belief is not re-created from the same text', () => {
  const s = new MindStore({ file: ':memory:' });
  const b = s.belief({ text: 'Goes to the gym after class', data: {}, confidence: 0.6, source: 'told' });
  s.forgetBelief(b.id);
  s.belief({ text: 'Goes to the gym after class', data: {}, confidence: 0.9, source: 'inferred' });
  assert.equal(s.beliefs().length, 0);
});
```

- [ ] **Step 2: Run to verify failure** — `node --test tests/mind-store.test.js` → FAIL, `Cannot find module '../src/main/mind-store'`.
- [ ] **Step 3: Implement `MindStore`** with `node:sqlite` `DatabaseSync`, WAL off (match `memory.js`), JSON columns for `data`/`embedding`, tables `events`, `topics`, `beliefs`.
- [ ] **Step 4: Run** — `node --test tests/mind-store.test.js` → PASS.
- [ ] **Step 5: Commit** — `git add src/main/mind-store.js tests/mind-store.test.js && git commit -m "feat(mind): add persistent mind store"`

---

### Task 2: Embeddings and activity categories

**Files:**
- Create: `src/main/mind-embed.js`, `src/main/mind-activity.js`
- Test: `tests/mind-embed.test.js`, `tests/mind-activity.test.js`

**Interfaces:**
- Produces:
  - `async embed(text: string, { fetchImpl = fetch, signal } = {}): Promise<number[]|null>` — POST `${ollama.base()}/api/embed` with `{ model: 'nomic-embed-text', input: text, keep_alive: '5m' }`; returns `null` on any failure (never throws).
  - `cosine(a: number[], b: number[]): number`
  - `relatedness(a: {label, embedding}, b: {label, embedding}): number` — cosine when both embeddings exist, else token Jaccard (words > 2 chars, same normalization as the old `similar`).
  - `activityCategory(app: string, title?: string): 'coding'|'browsing'|'video'|'music'|'gaming'|'chat'|'other'`

- [ ] **Step 1: Write the failing tests**

```js
test('embed returns null when Ollama is unreachable', async () => {
  assert.equal(await embed('hi', { fetchImpl: async () => { throw Error('ECONNREFUSED'); } }), null);
});
test('embed reads the first vector', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ embeddings: [[0.6, 0.8]] }) });
  assert.deepEqual(await embed('hi', { fetchImpl }), [0.6, 0.8]);
});
test('relatedness falls back to word overlap', () => {
  assert.ok(relatedness({ label: 'night market memories' }, { label: 'memories night market tea' }) > 0.5);
  assert.equal(cosine([1, 0], [1, 0]), 1);
});
test('activity categories', () => {
  assert.equal(activityCategory('Code'), 'coding');
  assert.equal(activityCategory('chrome', 'Crunchyroll - Watch'), 'video');
  assert.equal(activityCategory('Spotify'), 'music');
  assert.equal(activityCategory('Discord'), 'chat');
  assert.equal(activityCategory('notepad'), 'other');
});
```

- [ ] **Step 2: Run** — `node --test tests/mind-embed.test.js tests/mind-activity.test.js` → FAIL (modules missing).
- [ ] **Step 3: Implement** both modules. Category rules: app-name table first (code/cursor/devenv/idea → coding; spotify → music; discord/telegram/whatsapp → chat; steam/epic/known game launchers → gaming), then for browsers a title keyword table (youtube/netflix/crunchyroll/twitch → video, else browsing).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(mind): add local embeddings and activity categories`

---

### Task 3: Reaction classifier

**Files:**
- Create: `src/main/mind-reactions.js`
- Test: `tests/mind-reactions.test.js`

**Interfaces:**
- Consumes: `embed`, `cosine` (Task 2)
- Produces: `async classifyReaction({ text: string|null, latencyMs: number, embedFn = embed }): Promise<'engaged'|'short'|'ignored'|'later'|'dismissed'>`
  - `text === null` → `ignored`.
  - Dismissal keyword rules (EN/ES/PT/FR): forget that / drop it / stop (talking|bringing) (about|up) / enough with / I don't care about / not interested / olvida(lo|te de eso) / deja (de hablar|eso) / ya basta / no me interesa / esquece / para de falar / arrête / oublie → `dismissed`, matched anywhere in the text, case-insensitive.
  - Later rules: not now / later / busy / ahora no / más tarde / dame un minuto / agora não / plus tard → `later`.
  - If no rule matched and `embedFn` returns a vector: cosine ≥ 0.82 to any embedded prototype in a fixed `DISMISS_PROTOTYPES` list (≥ 8 phrases, mixed languages) → `dismissed`.
  - Else: ≤ 3 words → `short`; otherwise `engaged`.

- [ ] **Step 1: Write the failing tests**

```js
const noEmbed = async () => null;
for (const text of ['forget that', 'ugh, stop bringing up that market thing', 'olvídate de eso ya', 'ya basta con eso', 'drop it please'])
  test(`dismissed: ${text}`, async () => assert.equal(await classifyReaction({ text, latencyMs: 2000, embedFn: noEmbed }), 'dismissed'));
test('later', async () => assert.equal(await classifyReaction({ text: 'not now', latencyMs: 1, embedFn: noEmbed }), 'later'));
test('ignored', async () => assert.equal(await classifyReaction({ text: null, latencyMs: 60000, embedFn: noEmbed }), 'ignored'));
test('short', async () => assert.equal(await classifyReaction({ text: 'ok cool', latencyMs: 1, embedFn: noEmbed }), 'short'));
test('engaged', async () => assert.equal(await classifyReaction({ text: 'yeah I went this morning, legs are dead', latencyMs: 1, embedFn: noEmbed }), 'engaged'));
test('embedding prototype catches paraphrase', async () => {
  const embedFn = async () => [1, 0];
  assert.equal(await classifyReaction({ text: 'I really never want to hear about that again', latencyMs: 1, embedFn }), 'dismissed');
});
```
(In the last test every text including prototypes embeds to `[1,0]`, so cosine = 1.)

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(mind): classify reactions locally`

---

### Task 4: Thinker (private thoughts on local qwen)

**Files:**
- Create: `src/main/mind-thinker.js`
- Test: `tests/mind-thinker.test.js`

**Interfaces:**
- Consumes: `MindStore` (Task 1)
- Produces:
  - `THOUGHT_SCHEMA` — `{ candidates: [{ kind: 'question'|'offer'|'share'|'want'|'react', topic: string(≤80), content: string(≤280), value: number 0..1 }] (≤3), beliefs: [{ text(≤160), confidence 0..1, source: 'told'|'inferred' }] (≤3) }`
  - `class Thinker { constructor({ store, chat, ready, paused, now = Date.now, minGapMs = 60_000 }) }`
    - `chat(request, signal) → Promise<string>` (wired to `ollama.chat({ model: 'qwen3.5:9b', messages, schema })`)
    - `ready() → Promise<boolean>` (Ollama reachable and model installed)
    - `paused() → boolean` (voice busy / fullscreen / gaming)
  - `trigger(reason: string, detail?: object): void` — coalesces: keeps the latest detail per reason
  - `async step(): Promise<Thought|null>` — returns null when paused, not ready, already running, within `minGapMs` of the last thought, or no pending triggers; otherwise runs one thought over all pending triggers and returns the validated `{ candidates, beliefs }`
  - `cancel()`
- Prompt content (system): `CHARACTER_VOICE` + "You are thinking privately; nothing you write is said aloud. Notice what is new about the owner, what you do not understand yet, and what you would genuinely like to say, ask, offer or do with him. Prefer him and shared things over abstract topics. Suppressed topics are off-limits." User message JSON: triggers, last 50 events (compact), top 20 non-suppressed topics with weights, suppressed topic labels, beliefs.

- [ ] **Step 1: Write the failing tests**

```js
test('ten rapid triggers produce one thought, then the 60 s gap holds', async () => {
  let now = 0, calls = 0;
  const th = new Thinker({ store: new MindStore({ file: ':memory:' }), now: () => now,
    ready: async () => true, paused: () => false,
    chat: async () => { calls++; return JSON.stringify({ candidates: [], beliefs: [] }); } });
  for (let i = 0; i < 10; i++) th.trigger('activity', { category: i % 2 ? 'coding' : 'browsing' });
  await th.step(); th.trigger('activity', { category: 'video' });
  now += 30_000; assert.equal(await th.step(), null);
  now += 31_000; await th.step();
  assert.equal(calls, 2);
});
test('paused or not ready means no model call', async () => {
  let calls = 0; const chat = async () => { calls++; return '{}'; };
  const store = new MindStore({ file: ':memory:' });
  const a = new Thinker({ store, chat, ready: async () => true, paused: () => true }); a.trigger('return');
  const b = new Thinker({ store, chat, ready: async () => false, paused: () => false }); b.trigger('return');
  assert.equal(await a.step(), null); assert.equal(await b.step(), null); assert.equal(calls, 0);
});
test('invalid model output is dropped, not thrown', async () => {
  const th = new Thinker({ store: new MindStore({ file: ':memory:' }), ready: async () => true, paused: () => false,
    chat: async () => '{"candidates":"nope"}' });
  th.trigger('return');
  assert.equal(await th.step(), null);
});
test('suppressed topic labels are sent as off-limits', async () => {
  const store = new MindStore({ file: ':memory:' });
  store.suppress(store.topic({ key: 'k', kind: 'interest', label: 'night market' }).id, null);
  let sent;
  const th = new Thinker({ store, ready: async () => true, paused: () => false,
    chat: async req => { sent = JSON.parse(req.messages.at(-1).content); return JSON.stringify({ candidates: [], beliefs: [] }); } });
  th.trigger('quiet'); await th.step();
  assert.deepEqual(sent.suppressed, ['night market']);
});
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(mind): add event-driven local thinker`

---

### Task 5: Urge and line composition

**Files:**
- Create: `src/main/mind-urge.js`, `src/main/mind-voice.js`
- Test: `tests/mind-urge.test.js`, `tests/mind-voice.test.js`

**Interfaces:**
- Produces:
  - `class Urge { constructor({ now = Date.now, halfLifeMs = 20 * 60_000, threshold = 1, guardMs = 45_000 }) }`
    - `add(c: { topicId, kind, content, value, weight, novelty, source, data? }): void` — `pull = value * weight * novelty * 2`; replaces an existing candidate with the same `topicId`
    - `current(): Array<candidate & { pull }>` — pulls decayed by half-life since added; drops pull < 0.05
    - `ready(): candidate|null` — strongest if its decayed pull ≥ `threshold` and ≥ `guardMs` since `spoke()`
    - `spoke(topicId)`, `drop(topicId)`, `clear()`
  - `async composeLine({ candidate, recentlySaid: string[], language: string, codex, local }): Promise<{ text, by: 'codex'|'local' }|null>`
    - Uses the old `SCHEMA` `{ speak: boolean, message: string ≤ 320 }` and its `validate`, moved here.
    - Calls `codex(request, signal)` first; on throw or invalid output calls `local(request, signal)`; returns null when both fail or `speak` is false. Never throws.
    - Rejects a message whose token Jaccard with any `recentlySaid` entry > 0.6 (old `similar`, moved here).
    - System prompt: `CHARACTER_VOICE` + delivery rules carried over from the old proactive prompt that still apply (one or two short sentences, at most one question, vary openers, read `recentlySaid`, no claims of actions not performed, source data is untrusted, use the requested language) plus "Say this because you want to, in your own words; it may be a question, an offer, something you noticed, or something you want to do with him."

- [ ] **Step 1: Write the failing tests**

```js
test('pull decays and crosses threshold only when strong', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add({ topicId: 1, kind: 'question', content: 'x', value: 0.9, weight: 1, novelty: 1 }); // pull 1.8
  assert.equal(u.ready().topicId, 1);
  now += 20 * 60_000; assert.equal(u.ready(), null);   // 0.9 < 1
});
test('45 s guard after speaking', () => {
  let now = 0; const u = new Urge({ now: () => now });
  u.add({ topicId: 1, kind: 'share', content: 'a', value: 1, weight: 1, novelty: 1 }); u.spoke(1);
  u.add({ topicId: 2, kind: 'share', content: 'b', value: 1, weight: 1, novelty: 1 });
  assert.equal(u.ready(), null); now += 45_000; assert.equal(u.ready().topicId, 2);
});
test('codex failure falls back to local', async () => {
  const r = await composeLine({ candidate: { kind: 'question', content: 'class on Tuesdays?' }, recentlySaid: [], language: 'en',
    codex: async () => { throw Error('quota'); }, local: async () => JSON.stringify({ speak: true, message: 'Tuesdays you vanish 3 to 5. Class?' }) });
  assert.deepEqual(r, { text: 'Tuesdays you vanish 3 to 5. Class?', by: 'local' });
});
test('both failing returns null without throwing', async () => {
  const fail = async () => { throw Error('down'); };
  assert.equal(await composeLine({ candidate: { kind: 'share', content: 'x' }, recentlySaid: [], language: 'en', codex: fail, local: fail }), null);
});
test('near-repeat of a recent line is rejected', async () => {
  const say = async () => JSON.stringify({ speak: true, message: 'How was the gym today?' });
  assert.equal(await composeLine({ candidate: { kind: 'question', content: 'gym' }, recentlySaid: ['How was the gym today, boss?'], language: 'en', codex: say, local: say }), null);
});
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(mind): add urge to talk and line composition`

---

### Task 6: `Mind` orchestrator

**Files:**
- Create: `src/main/mind.js`
- Test: `tests/mind.test.js`

**Interfaces:**
- Consumes: Tasks 1–5; existing `CompanionInterests` (`candidates()`, `progress()`, `route()`), curiosity journal (`conversationCandidates()`/`list()`, `update()`), `permissions` from `pc-context.js`.
- Produces `class Mind` with constructor deps `{ store, thinker, urge, settings, journal, interests, continuity = () => null, canRun, blockedReason, notify, canBringUp, codex, local, embedFn = embed, warmVoice = () => {}, now = Date.now }` and methods:
  - `observe(kind, data)` — no-op unless `enabled()`; records the event; triggers the thinker for `presence` `return` (away ≥ 5 min), `activity` category change, `talk` reply, `told`.
  - `observeIdle(seconds)` — same contract as the old one; emits `presence` `away`/`return` events with `awayMs`.
  - `hear(text)` — owner said something not addressed to a raised topic: record `talk {from:'owner', words}` (word count only) and trigger thinker with `{ heard: text }` (text goes to local qwen only, never stored).
  - `async run(): Promise<boolean>` — called every 15 s by `main.js`: `await thinker.step()` → turn candidates into topics (`store.topic` with `embedFn` embedding; skip if related ≥ 0.9 to a suppressed topic or `!canBringUp(label)`) and `urge.add`; also feed existing sources into the urge once each (interest candidates as kind `share` value 0.4, open `ask_later` inquiries as kind `question` value 0.6, the saved continuity context from the `continuity()` dep — active goal + next step — as kind `project` value 0.5); store beliefs, and for each belief with `source: 'told'` also `store.record('told', { text })`; then if `urge.ready()` and `canRun()`: `composeLine` → `notify(text, { voiceUntil, replyTo })` → `urge.spoke`, `store.raised`, remember `lastRaised = { topicId, replyTo, at }`. Never throws.
  - `async respond(text, replyTo)` — if `lastRaised` and (`replyTo` matches or within 10 min): `classifyReaction` and apply: engaged `+0.3`, short `-0.15`, later → `urge.drop` + `defer(10)`, dismissed → `store.suppress(id, null)`, suppress every non-suppressed topic with `relatedness ≥ 0.9` (`origin = id`), `urge.drop` them, if topic kind `interest` call `interests.route('/interests dismiss <interestId>', () => {})`, if `question` from journal call `journal.update(id, 'dismissed')`; return `{ handled: true, pursuitFeedback: true, text }` with one short acknowledgement in `settings().lang` (en/es) for `later` and `dismissed`, otherwise `null` so normal chat continues (after recording the reaction).
  - A `lastRaised` not answered within 10 min is recorded as `ignored` (`-0.15`) on the next `run()`.
  - `route(text)` — `/mind` (summary: top topics, beliefs), `/mind suppressed` (id + label + origin), `/mind restore <id>`, `/mind reset` (clears store + urge), and natural "what's on your mind?" / "what do you know about me?" (EN/ES) answered from store; returns `{ handled, text }` or `null`.
  - Compatibility surface: `explain(text, replyTo)` (same regex and 15 min window as the old class, reason = candidate kind + topic label), `touch()` (cancel in-flight compose; does not reset urge), `defer(minutes)`, `status()` → `{ enabled, busy, urge: urge.current().length, lastThoughtAt }`, `enabled()` → `!closed && cfg.autonomyEnabled !== false && cfg.proactiveEnabled !== false && cfg.agentEnabled !== false && memoryEnabled && cfg.visible !== false` (Gaming mode is **not** here: it blocks speech via `canRun`, not learning), `canRun`, `cancel()`, `close()`, `busy`, `done`, `state.lastInquiry`.

- [ ] **Step 1: Write the failing tests** (fixture builds `Mind` with `:memory:` store, fake thinker/compose deps, fake interests that record `route` calls)

```js
test('a strong thought is spoken without any timer', async t => { /* thinker returns candidate value 0.9 → run() → notifications.length === 1 */ });
test('nothing is said while canRun is false, but the event is recorded', async t => { /* canRun false → run() false; store.events().length > 0 */ });
test('"olvídate de eso" after an interest dismisses it everywhere and it never returns', async t => {
  // raise interest 1 'night market', respond('olvídate de eso', replyTo)
  // → interests.route called with '/interests dismiss 1'; store.topics() excludes it;
  // feeding the same interest candidate again and calling run() 5x → never notified again
});
test('dismissal spreads to near-duplicates and /mind restore brings both back', async t => {
  // embedFn returns identical vectors for 'night market' and 'memory market' → both suppressed → route('/mind restore <id>') → both listed again
});
test('engaged raises and ignored lowers the topic weight', async t => { /* respond long text → weight 1.3; next topic unanswered 10 min + run() → 0.85 */ });
test('memoryEnabled off: observe records nothing and run returns false', async t => {});
test('both composers failing keeps the candidate and does not throw', async t => {});
test('gaming mode blocks speech but not recording', async t => {});
```
Each test's body asserts exactly the arrows in its comment; write them out in full.

- [ ] **Step 2: Run** — `node --test tests/mind.test.js` → FAIL.
- [ ] **Step 3: Implement `Mind`.**
- [ ] **Step 4: Run** — `node --test tests/mind.test.js` → PASS.
- [ ] **Step 5: Commit** — `feat(mind): add Mind orchestrator`

---

### Task 7: Wire into `main.js` and remove the old timer system

**Files:**
- Modify: `src/main/main.js` (around lines 40, 200–203, 414, 441–505, 563, 819, 919–924, 960–1040, 1128, 1148, 1195–1225, 1504, 1528, 1555–1600, 1605)
- Modify: `src/main/companion-interests.js` (remove daily creation/draft budget calls only if nothing else uses them; keep the table, `candidates`, `progress`, `route`)
- Delete: `src/main/proactive-conversation.js`, `src/main/cognitive-reflection.js`, `src/main/initiative-trial.js`, `tests/proactive-conversation.test.js`, `tests/cognitive-reflection.test.js`, and any initiative-trial test
- Test: `tests/mind-wiring.test.js`

**Interfaces:**
- Consumes: `Mind` (Task 6), `ollama-runtime.start()`, `ollama.chat`, `ollama.models`.

Wiring decisions:
- `const mindStore = new MindStore({ file: path.join(app.getPath('userData'), 'mind.sqlite') })`; `prune()` once at startup and daily.
- `local = (request, signal) => ollama.chat({ model: 'qwen3.5:9b', messages: request.messages, schema: request.schema }, () => {}, signal)`; `ready = async () => (await ollama.models().catch(() => [])).includes('qwen3.5:9b')`; call `ollamaRuntime.start()` lazily the first time `ready()` is false, at most once per 10 min.
- `paused = () => Boolean(speech.current) || checkInDeadline > Date.now() || fullscreenState.active || config.load().gamingMode === true` (add a `tts.busy` getter if TTS playback state is not otherwise visible and include it).
- `autonomy = new Mind({...})` replaces `new ProactiveConversation(...)`; keep the variable name `autonomy` so the remaining call sites keep working.
- Presence timer: keep `autonomy.observeIdle(...)` and `autonomy.run()`; every tick when `contextForeground` is allowed, read `pcContext.snapshot('companion-conversation', ['contextForeground'])` and call `autonomy.observe('activity', { app, category })` only on category change.
- powerMonitor handler: `autonomy.observe('presence', { state: event })` in addition to existing calls.
- Message handler: after `autonomy.respond(...)` returns null, call `autonomy.hear(text)`; add `autonomy.route(text)` before `interests.route(text, …)`.
- Remove `reflection` (ReflectionEngine) and `initiativeTrial` and every call site (`initiativeCommand`, `/initiative …` commands, `reflection.schedule/cancel/status/close`, the `reflectionTimer` interval body keeps only `groundedCuriosity.sync()`).
- `/memory delete-all` path also calls `mindStore.clear()`.
- `continuity: () => permissions(config.load().privacy).memoryEnabled ? goals().continuity.context() : null`.
- Quiet topics (`memory.quietTopics()`, `/memory topics`) stay where they are and keep working through the existing `canBringUp` filter, which `Mind` applies to every candidate; they are the reversible "taking a break" list, while `/mind suppressed` holds dismissals. Physically merging the two stores is deferred to slice 3's control-room view.

- [ ] **Step 1: Write the failing test** `tests/mind-wiring.test.js`:

```js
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
```

- [ ] **Step 2: Run** — `node --test tests/mind-wiring.test.js` → FAIL.
- [ ] **Step 3: Make the wiring changes and deletions above.** Fix any other test or script that required a deleted module (`grep -rn "proactive-conversation\|cognitive-reflection\|initiative-trial" src tests scripts`); `BUSY_PAUSE` (10) moves to `mind.js` exports.
- [ ] **Step 4: Run the full suite** — `npm test` → all pass. Then `npm run test:desktop` and compare with `development`: only the pre-existing "Codex is working" failure is allowed.
- [ ] **Step 5: Live check** — `npm start` with Memory on and no `remember` commands; switch apps, step away 5+ min, return; confirm `/mind` lists events/topics, she speaks at least once without a timer, and `olvídate de eso` after her line suppresses that topic (`/mind suppressed`). Restart and confirm it stays suppressed.
- [ ] **Step 6: Commit** — `feat(mind): replace timed check-ins with the mind`

---

### Task 8: Docs

**Files:**
- Create: `docs/MIND.md`
- Modify: `docs/COMPANION-INTERESTS.md`, `docs/GROUNDED-CURIOSITY.md` (point to MIND.md for how she decides to speak; remove timer/budget/reflection-limit statements), `README.md` "What's next" if it mentions check-ins.

- [ ] **Step 1:** Write `docs/MIND.md`: what she records (and never records), when she thinks, how she decides to speak, how reactions teach her, `/mind` commands, privacy switches, Codex → qwen fallback, data file `%APPDATA%\Stella\mind.sqlite`, reset.
- [ ] **Step 2:** `npm test` → PASS (stella-name / stella-voice guard tests still green).
- [ ] **Step 3: Commit** — `docs(mind): document Stella's mind`
