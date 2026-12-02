# Stella's mind

Stella has a persistent local mind. It replaces the old timed check-ins: there is
no 5–15 minute schedule, no daily topic budget and no hourly reflection limit.
She speaks when something real is on her mind and you are reachable, and she
learns from how you react.

The mind keeps its own database on your PC. Design background is in
[the design spec](superpowers/specs/2026-12-01-stella-mind-design.md). This page
describes what the code does today (slice 1).

## What she records

Compact, timestamped events in `%APPDATA%\Stella\mind.sqlite`:

- **Presence**: you went away (idle for five minutes or more), you came back,
  and Windows lock, unlock, suspend and resume.
- **Activity**: which app is in front and a coarse category (coding, browsing,
  video, music, chat, gaming or other).
- **Talk**: metadata only. Who spoke, which topic, how you reacted, how long you
  took, and a word count of what you said.
- **Told**: facts she believes you told her, as short structured statements.

She also keeps **topics** (things she could bring up, each with a weight that
rises and falls with your reactions, and a suppressed flag) and **beliefs** about
you (short statements with a confidence and a source: told or inferred).

She never records transcripts, page contents or window titles. A title is only
looked at to choose a category (for example video or browsing) and is then
thrown away. What you say is handed to the local thinker as context for a
thought, but only its word count is stored as an event.

## Privacy switches

The mind only runs while **Memory** (`memoryEnabled`) is on. It also needs the
companion switches (Start conversations, Companion check-ins, agent) to be on.

| Switch | Effect |
|---|---|
| `memoryEnabled` | Off: nothing is observed, thought or said by the mind. |
| `contextForeground` | Needed to record app and activity category. Presence is recorded without it. |
| `contextTitles` | Lets the window title help pick a category. The title is never stored. |

Events older than 120 days are pruned (checked once a day). Gaming mode and
fullscreen stop her from speaking but not from recording what happens.

## When she thinks

Thinking is event-driven, not a clock. Something happening queues a thought:

- you return after being away for five minutes or more,
- the activity category changes,
- you reply to something she raised,
- you tell her something, or you say something to her.

A thought needs at least 60 seconds since the previous one and only one runs at
a time. The app checks the situation every 15 seconds and runs a thought when
one is queued and allowed.

Thinking runs on **local `qwen3.5:9b` only** (through Ollama). It never calls
Codex. Ollama is started lazily: the first time a thought needs the model and it
is not available, Stella starts it (at most once per 10 minutes). It is never
started just by launching the app.

A thought sees recent events, her top topics, suppressed topics (off-limits) and
current beliefs. It can produce up to three things she might say (a question, an
offer, something to share, something she wants to do with you, or a reaction) and
up to three beliefs.

Thinking pauses while you are talking to her, while she is speaking, while a
reply window to a spoken check-in is open, during fullscreen and in Gaming mode.
Starting Gaming mode or fullscreen also aborts a thought that is already running.

Besides thoughts, the mind picks up things that already exist: interests you
already have, saved project goals with a next step, and open project questions
that were marked to ask later.

## How she decides to speak

Every candidate topic adds a pull that fades with a 20 minute half-life. The pull
combines how valuable the thought seemed, the topic's weight (learned from your
reactions) and how recently she raised it (a topic she just raised is much less
attractive, recovering over a day). When the strongest pull crosses the threshold,
and you are reachable, she speaks it.

The only built-in spacing is a guard: she will not start a new line within 45
seconds of her previous one. There is no daily limit.

She speaks only when none of these hold: the session is locked or suspended,
a fullscreen window is active, a voice or text conversation is open, she is busy
with something else, the overlay is hidden, you have been idle for five minutes,
or Gaming mode is on. Saying "not now" or "later" to her line also holds her back
for ten minutes.

**Wording.** The line is composed by Codex first. If Codex fails or is
unavailable, the local `qwen3.5:9b` model writes it, so she stays present. She
sees her recent lines and stays silent rather than repeat herself. Her voice
comes from the persona in `personality.js`.

**Why.** Ask "Why did you bring that up?" within 15 minutes of a line and she
tells you the reason.

## How reactions teach her

Your reply to something she raised is classified:

| Reaction | Effect |
|---|---|
| Engaged | The topic's weight goes up. |
| Short (three words or fewer) | Weight goes down. |
| Ignored (no reply within 10 minutes) | Weight goes down. |
| Later ("not now", "ahora no", "plus tard"…) | The topic is set aside and she waits ten minutes. |
| Dismissed | The topic is suppressed for good. |

Any "drop it", "forget that", "stop bringing that up" or equivalent (English,
Spanish, Portuguese, French) in reply to her line suppresses that topic. She
acknowledges it once. Topics that are near duplicates (embedding similarity of
0.9 or more) are suppressed along with it, and each one is listed so you can see
what was caught. If the topic came from an interest or a project question, that
interest or question is dismissed too. Dismissal needs no confirmation.

## Asking about her mind

Natural questions work in English and Spanish: "What's on your mind?" ("¿En qué
estás pensando?") shows her strongest topics, and "What do you know about me?"
("¿Qué sabes de mí?") lists her beliefs about you.

| Command | What it does |
|---|---|
| `/mind` | Her top topics and her beliefs. |
| `/mind suppressed` | Suppressed topics, with the topic each one was caught alongside. |
| `/mind restore <id>` | Un-suppress a topic and any topics suppressed because of it. |
| `/mind reset` | Clear her mind: events, topics and beliefs (including the suppressed list). |

`/memory delete-all` also resets the mind.

## What slice 1 does not do yet

- **No new self-chosen interests.** Nothing creates fresh interests any more.
  Existing interests still feed the mind and still obey
  [COMPANION-INTERESTS.md](COMPANION-INTERESTS.md).
- **Grounded-curiosity questions no longer surface on their own.** Project
  evidence is still collected and reviewable (see
  [GROUNDED-CURIOSITY.md](GROUNDED-CURIOSITY.md)), but the reflection step that
  marked questions to ask later was removed. This is a known gap for slice 2.
- No rhythm or reaction neural networks yet, and no control-room view of her mind.
  Use `/mind` for now.

## Code

`src/main/mind.js` (events, topics, speaking), `mind-thinker.js` (local thoughts),
`mind-urge.js` (pull and threshold), `mind-voice.js` (Codex then local wording),
`mind-reactions.js` (reaction classes), `mind-store.js` (SQLite), `mind-embed.js`
(similarity), `mind-activity.js` (activity category).
