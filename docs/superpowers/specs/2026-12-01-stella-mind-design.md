# Stella's mind: learning, curiosity and spontaneous talk

Date: 2026-12-01 · Status: awaiting owner approval · Branch: `feature/stella-mind`

## Intent

Stella should feel like a thinking person who lives alongside the owner, not a
scripted assistant. Today she remembers facts on request, talks on a 5–15 minute
timer, picks topics from a fixed small-talk list or from her own invented
interests, and never learns from how the owner reacts. The owner's concrete
complaints:

- She brings up random things unrelated to him.
- She does not learn from him. Her self-chosen interest ("a night market where
  memories are currency") kept resurfacing after he said "forget that" about five
  times — plain-language "forget" only reaches personal memory (and needs an ID);
  it never reaches `companion_interests`, so the topic stays `exploring`.
- She shows no curiosity about him: what he does, what he is doing now.
- Her talking feels scheduled, not like she has something on her mind.

What he wants instead, in his words: she remembers what he is probably going to
do right now (when he gets out of class, whether he already went to the gym),
predicts things, offers to do things based on the hour or patterns she found,
is genuinely curious, speaks on her own "when she wants", asks him things, and
has her own personality — including asking him to do things *she* likes.

## Goals

1. **Learning from life.** Stella builds and keeps a model of the owner's rhythm
   and preferences from what she observes and from his reactions, without him
   dictating "remember X".
2. **Curiosity about him.** Her questions come from gaps and surprises in that
   model ("Tuesdays you're gone 3–5. Class?"). Answers fill the gap.
3. **Anticipation.** Once a habit is confident she offers instead of asks
   ("You're usually back from the gym by now — want your playlist?").
4. **Spontaneous talk.** No fixed timer. An internal urge to talk builds from
   real things on her mind and she speaks when it is strong enough and he is
   reachable. Some hours silent, sometimes several lines close together.
5. **Every reaction teaches.** Engagement raises a topic, short answers and
   ignoring lower it, an explicit "drop it / forget that / stop" in any wording
   kills it for good — whatever kind of thing it was (interest, belief, question,
   suggestion).
6. **Her own personality that grows.** A stable core voice (the FRIDAY-style
   persona in `personality.js`) plus an evolving layer: likes, opinions and wants
   she forms from shared experience, and things she asks him to do with her.
7. **Real neural networks that train locally** on his data (rhythm and reaction
   models), on his PC.

## Non-goals (this project)

- Calendar and location input. Explicitly deferred; the design must leave a clean
  place to add them later as new event sources.
- Retraining/fine-tuning a language model on conversations (approach C below).
- Changing her look, voice, wake word or tools.
- Multi-user support.

## Anti-goals

- **Feeling scripted.** This is the owner's single success criterion. Repeated
  phrasings, canned topic lists, predictable cadence, or ignoring what he said
  are failures even if everything technically works.
- Repeating anything after a clear no.
- Making her dumber: conversation quality must stay at today's Codex level.

The owner explicitly does **not** mind her being chatty or pushing her own
wants, so frequency is not a failure condition by itself.

## Constraints and what exists today

- Electron app, Node ≥ 22.13, main-process modules in `src/main/`, SQLite via
  `node:sqlite` in `%APPDATA%\Stella`. No Python ML stack (torch not installed);
  `onnxruntime-web` is inference-only.
- Brain: Codex (`codex-brain.js`, `inferCognitive`) — remote, usage-limited.
- Local LLM plumbing exists: hidden Ollama server on port 11435
  (`hidden-ollama.js`, `ollama.js`) sharing the regular install's models.
  Installed locally: `qwen3.5` and `nomic-embed-text`. GPU: RTX 5070 Ti laptop,
  12 GB (Whisper may also use it).
- Signals available now: foreground app (+ title if permitted) via
  `pc-context.js`, system idle time, lock/suspend/resume (`powerMonitor`),
  fullscreen/gaming state, conversation text and timing, saved memories,
  goals/projects, check receipts, reminders.
- Availability gating: `checkInBlock()` in `main.js` (session, fullscreen,
  active conversation, busy, overlay hidden, idle ≥ 300 s).
- Existing pieces this replaces or absorbs: `ProactiveConversation` (timer,
  small-talk `TOPICS`), `CompanionInterests` (self-chosen interests, daily
  budgets), `GroundedCuriosity` / `ReflectionEngine` (inquiries),
  `cognitive-reflection.js`.
- Privacy permissions in config (`memoryEnabled`, `memoryRecall`,
  `contextForeground`, `contextTitles`, …) must keep governing what is observed.

## Approaches

- **A. Mind on the existing brain.** Persistent local mind state (observations,
  beliefs with confidence, her tastes and mood, urge to talk); Codex does all
  private thinking and decides when to speak. Fastest to feel alive; frequent
  private thoughts burn Codex usage; no network actually trains.
- **B. A + small local neural networks (chosen).** Same mind, plus small models
  that train on the owner's data on his PC (rhythm model, reaction model);
  cheap background thinking on local `qwen3.5` via the hidden Ollama server;
  Codex reserved for what she says aloud. Literal "neural network that learns",
  cheap to run, natural slot for calendar/location later. Rhythm predictions
  need ~2 weeks of data, so she starts curious and gets sharp.
- **C. Fine-tune a local LLM on conversations.** Brain literally changes, but
  heavy GPU training, noticeably weaker than Codex, personality drift risk, slow
  feedback. Rejected as the base; possible future layer.

Owner picked **B** on 2026-12-01.

## Design

### 1. Life timeline (event log)

New `mind.sqlite` (or new tables in a new store — builder's call) recording
compact, timestamped events. No transcripts or page bodies.

- Presence: PC active / idle start-end / lock / unlock / suspend / resume /
  app start-quit.
- Activity: foreground app changes, reduced to an **activity category**
  (coding, browsing, video, music, gaming, chat, other) plus app name;
  titles only when `contextTitles` is allowed and only to derive the category.
- Talk: each conversation turn's metadata — who started it, topic id, the
  owner's reaction class (see §6), latency.
- Told: things the owner states about his life ("back from the gym", "I have
  class at 3") extracted into structured events (activity, time, place-less).
- Hooks for future sources (calendar, location) as more event types.

Retention: rolling window (my call: 120 days raw, aggregates kept), respecting
`memoryEnabled`; "delete all memories" also clears the mind.

### 2. Mind state

Structured, persistent, inspectable:

- **Beliefs about him**: text + structured form (e.g. `{activity:'gym',
  days:[1,3,5], window:'17:00-19:00'}`), confidence 0–1, source (told /
  inferred / confirmed), evidence count, last confirmed. Beliefs replace the
  "I prefer…" phrase-trigger memory candidates as the main learning path;
  explicit `remember …` still writes personal memory as today.
- **Open questions**: gaps and surprises the mind wants resolved, each with a
  value (how much the answer would improve her model).
- **Topics**: every subject she can raise (her interests, his projects, habits,
  questions, suggestions) with an embedding (`nomic-embed-text`), an interest
  weight, and a suppression flag.
- **Her self**: evolving likes/dislikes/opinions and wants, each with origin
  (what shared moment it came from), plus a short-lived mood. The stable core
  persona in `personality.js` is unchanged; this layer is injected alongside it.

### 3. Local neural networks

Small models implemented in plain JS in the main process (no new dependency;
my call), trained online in milliseconds–seconds when new events arrive,
weights saved to the mind store.

- **Rhythm model.** Input: hour and weekday (sin/cos), minutes since last
  presence change, last N activity categories, (later) calendar/location
  features. Output: probability distribution over the next activity / away
  state over the next ~60 minutes. Small MLP, recency-weighted training so old
  habits fade (semester changes). Produces predictions with confidence, and
  *surprises* when reality diverges from a confident prediction.
- **Reaction model.** Input: topic embedding, topic kind, time of day, current
  activity category, how long since she last spoke. Output: probability the
  owner engages. Trained from §6 reaction labels.

Both start untrained; until they have enough data (builder sets thresholds),
the mind falls back to curiosity (asking) rather than prediction (offering).

### 4. Thinking loop (event-driven, not a clock)

Thoughts are triggered by things happening: he returns after an absence, an
activity change, a confident prediction coming due, a surprise, a reply from
him, a new belief, a long quiet stretch (her mind wanders to her own interests).
A thought runs on local `qwen3.5` through the hidden Ollama server with the
relevant slice of mind state, and produces structured output: zero or more
candidate things to say (question / offer / share / ask-a-favor / react),
updated beliefs or questions, mood nudge. Rate-limited only to protect the GPU
(e.g. not during fullscreen/gaming, back off if Whisper/TTS is busy).

### 5. Urge to talk

Each candidate has a pull = value × novelty × reaction-model probability ×
confidence-fit, decaying with time. The urge is the sum of live candidates.
When it crosses a threshold and the owner is reachable (existing `checkInBlock`
logic, minus the fixed cadence), she speaks the strongest candidate. **Codex**
composes the actual line from the candidate, mind state and persona so quality
stays where it is today. No minimum interval beyond a short guard against
talking over herself; no maximum. Returning-after-absence lifts reachability
even though the PC was idle.

### 6. Learning from reactions

Every reply to something she raised is classified (local model): engaged,
neutral/short, ignored (no reply within the voice/check-in window),
declined-for-now, or **dismissed** ("drop it", "forget that", "stop bringing
that up", in any wording/language). Effects:

- engaged → topic weight up, reaction-model positive example, possible new
  shared-experience seed for her tastes.
- short / ignored → weight down, negative example.
- declined-for-now → deferred, no penalty beyond a cool-down.
- dismissed → topic permanently suppressed, and anything with very similar
  embedding is suppressed too; if it was her interest it is dismissed; if it was
  a belief it is deleted. She acknowledges once and never raises it again.

"Forget that" right after any she-started topic is resolved against *that*
topic first, then personal memory — fixing the night-market bug class.

### 7. Her evolving personality

- Interests are seeded from shared things (his projects, music he plays, things
  they talked about) rather than standalone fiction; she may still have a pet
  topic of her own, but it is one candidate among many and lives or dies by his
  reactions like everything else.
- She can want things: ask him to listen to something, show her what he's
  building, try something with her. These are candidates like any other.
- Opinions/likes change slowly with evidence and are visible to him.

### 8. Transparency and control

- "What do you know about me?" / "What's on your mind?" answer from mind state.
- "That's wrong" corrects a belief. Existing `/memory` commands keep working.
- Control room → Memory section gains a "Stella's mind" entry (view beliefs,
  her likes, suppressed topics; reset mind). Visual design follows the existing
  Orbit style; builder's call on layout.

### 9. What happens to existing pieces

- `ProactiveConversation` timer and small-talk `TOPICS` are removed; their
  availability gates and voice delivery path are reused by §5.
- `CompanionInterests` daily budgets go away; existing interests migrate into
  topics (the night-market interest migrates like any other — the owner can
  dismiss it with plain words).
- Grounded-curiosity project inquiries (failed checks etc.) become candidate
  sources for the thinking loop.
- Personal memory (`memory.js`) stays as the explicit "remember" store.

## Delivery order

One project, built in three slices so each is usable on its own:

1. **Mind + reactions + spontaneous talk**: life timeline, mind state, thinking
   loop on local qwen, urge-to-talk replacing the timer, reaction learning and
   universal dismiss. Biggest effect on "feels scripted".
2. **Rhythm network**: habit learning, predictions, curiosity from surprises,
   offers at the right moment.
3. **Reaction network + evolving self**: learned engagement model, her tastes
   and wants growing from shared experience, control-room view.

## Settled after builder review (designer's calls, owner may override)

- **Codex use.** Private thinking moves fully to local qwen; ReflectionEngine's
  Codex calls are removed in slice 1, so Codex is spent only on lines she says.
  When Codex is unavailable or out of quota, she keeps talking with lines
  composed by local qwen (owner's choice, 2026-12-01): staying present matters
  more than peak eloquence. She switches back to Codex as soon as it is
  available again; no extra cap on talking is added for quota reasons.
- **GPU.** Thinking uses the installed `qwen3.5:9b` through hidden Ollama with a
  short keep-alive; thoughts are queued and paused while Whisper is transcribing
  or TTS is speaking, and never run in fullscreen/gaming. Reaction
  classification does **not** use the LLM: it is a small local classifier over
  `nomic-embed-text` embeddings (plus cheap keyword rules for dismissals), so it
  is fast and does not contend with TTS.
- **Dismissal.** Immediate, no confirmation dialog (the owner wants a "no" to
  simply stick). Reversible from the control room's "Stella's mind" view.
  Similarity spread is conservative (near-duplicates only) and every spread item
  is listed in that view. Deleting a belief keeps its raw events but marks them
  so they cannot re-create the same belief. The existing reversible quiet-topics
  feature merges into suppression ("not now" = cool-down, "drop it" =
  suppression). `memoryConfirmChanges` keeps governing explicit personal-memory
  edits only.
- **Privacy.** The mind requires `memoryEnabled` (as personal memory does).
  Presence events (idle, lock, suspend, resume) are recorded whenever it is on;
  activity categories additionally require `contextForeground`; titles stay
  governed by `contextTitles`. Gaming mode and fullscreen keep presence recording
  and training but block speech. No separate consent toggle.
- **Other modules in slice 1.** `cognitive-reflection.js`/ReflectionEngine and
  `initiative-trial.js` are removed (their jobs move into the thinking loop and
  urge). `interest-collaboration.js` (shared drafts) stays and is offered as a
  candidate when a topic is an interest. `media-preferences.js` stays as is.
  `companion-continuity.js` and grounded-curiosity inquiries become candidate
  sources.
- **Shipping.** Each slice is its own PR into `development`, merged after the
  owner checks it live (repo convention). Slice 1 must stand alone with the old
  timer gone and no rhythm network.

## Left to the builder

- Store layout, schemas, exact network sizes, training thresholds, decay rates
  and urge threshold tuning.
- Prompt wording for local thoughts and Codex lines, within the persona.
- Activity-category mapping for apps.
- Test strategy (the repo's node `--test` suite and electron smoke scripts).
