# Stella's mind, slice 2a: curiosity about the owner

Date: 2026-12-03 · Status: awaiting owner approval · Branch: `feature/stella-curiosity` (stacked on `feature/stella-mind`, PR #18)
Parent design: `2026-12-01-stella-mind-design.md` (this replaces its "slice 2" ordering: curiosity first, the rhythm network becomes slice 2b).

## Intent

The owner ran the slice 1 live check on 2026-12-03. The plumbing worked (events,
reactions, away/return), but the mind recorded:

- Both of her spontaneous lines were about her own old interest (the night market),
  4 minutes apart. Her only material was that interest, and his one engaged reply
  turned into beliefs that he is interested in it.
- He came back after a 2-hour absence and she said nothing.
- Windows Terminal and ChatGPT were categorised as "other", so she could not tell he
  was working.

His words: he wants her "to be curious about everything she doesn't know", "to
love learning about me and use that to be a better assistant", to "notice what I'm
doing in the PC, like if I'm working on her, or playing or just watching anime",
and to "be curious about what I do and what I like". When he comes back after being
away she should "ask where I was and how it went".

## Goals

1. **Curiosity about him first.** She keeps track of what she does not know about
   him and wants to find out. Questions about him outrank her own interests.
2. **Key moments always land.** Coming back after a real absence reliably produces
   a question (where were you, how did it go), worded fresh each time.
3. **She knows what he is doing.** She records the actual subject: the show, the
   game, the project, the site. She is curious about it at the right time
   (when he surfaces, not mid-episode or mid-match).
4. **Answers become knowledge.** What he tells her ("gym", "class, boring") is kept
   as a told fact, tied to time and day. This is the data slice 2b's rhythm network
   trains on. She follows up later using it.
5. **She uses what she knows.** Her normal chat (Codex brain) receives what her mind
   knows about him, so she is a better assistant, not only a better conversationalist.
6. **Slice 1 carry-overs:** grounded project questions surface again; "that's
   wrong" corrects a belief; a backoff when Codex and qwen both fail; the mind's
   Codex calls no longer share a client with interest collaboration.

## Non-goals

- The rhythm neural network, predictions and offers (slice 2b, after ~2 weeks of data).
- Calendar and location (later, as in the parent design).
- The evolving self and the control-room "Stella's mind" view (slice 3).
- Screenshots or reading page content. She knows titles, not what is on screen.

## Anti-goals

- **Feeling scripted.** Same rule as slice 1. A fixed "Welcome back! Where were you?"
  every time is a failure.
- **Interrupting.** Asking about the episode while it is playing, or talking during
  a game.
- **Interrogating.** A string of questions with no conversation in between. One
  question per line, and she reacts to the answer before asking another.
- **Her own interests crowding him out.** The night-market pattern from the live check.

## Constraints (what exists)

- Slice 1 modules: `mind-store`, `mind-embed`, `mind-activity`, `mind-reactions`,
  `mind-thinker`, `mind-urge`, `mind-voice`, `mind.js`; wiring in `main.js`
  (`observeActivity` every 15 s, `observeIdle`, `observeSession`).
- Activity events store `{app, category}` only; titles are used for the category and
  dropped (slice 1 global constraint). **This design changes that rule (owner's
  decision, 2026-12-03): full titles may be stored.**
- `pcContext.snapshot` returns `unavailable` in Gaming mode, so games are invisible today.
- The chat brain's context is assembled in `currentContext` (`main.js` ~388). It includes
  personal memory, goals and interests, but nothing from the mind.
- `mind-thinker` prompt: `CHARACTER_VOICE` + the private-thinking instruction; input is
  triggers, last 50 events, top 20 topics, suppressed labels, top 40 beliefs.
- Owner privacy settings today: memory on, `contextForeground`, `contextTitles`,
  `contextEvents` all on, `allApps` on.

## Approaches

- **A. Curiosity now, rhythm network later (chosen 2026-12-03).** Build slice 2a
  (this document); slice 2b adds the rhythm network once 2a has collected ~2 weeks of
  told and observed data.
- **B. Both at once.** One bigger project; the network would train on about a day of
  data and predict badly for weeks.
- **C. Rhythm first (original order).** Builds what matters least to him now, on data
  that does not exist yet. Dropped.

## Design

### 1. Seeing what he is doing (subjects and titles)

- Activity events gain `title` (full window title, owner's decision) and `subject`
  (a short label derived from the title and app). Examples:
  - VS Code / terminal title containing a folder → project, e.g. `Stella`.
  - Browser title `Frieren - Episode 12 - Watch on Crunchyroll - Mozilla Firefox` →
    `Frieren` (video, Crunchyroll).
  - A game process/window → the game name.
  - ChatGPT / Claude desktop → `chat with an AI` plus the conversation title if shown.
- Subject extraction is rule-based for common patterns (site and editor title
  formats), falling back to the cleaned title (app suffixes stripped). Builder's call
  on the rule set; tests must cover the examples above.
- Category fixes: terminals (`windowsterminal`, `wt`, `powershell`, `cmd`) → coding;
  AI chat apps → chat.
- **Privacy guard (designer's call):** titles from banking sites, password managers
  and private/incognito browser windows are never stored (category only). The list is
  conservative and documented in `docs/MIND.md`.
- A new event is recorded on a subject change, not only a category change.
- **Gaming mode:** keep recording the foreground app and title for the mind only
  (cheap; no snapshot of anything else). She still never speaks in Gaming mode.
- Retention stays 120 days; `/memory delete-all` still clears everything.

### 2. Sessions

The mind groups consecutive activity on the same subject into a **session**
(subject, category, start, end, duration). A session ends when the subject changes,
he goes away, or the PC locks. Sessions are what she is curious about ("you watched
Frieren for an hour") and what slice 2b trains on.

### 3. Moments (reliable curiosity)

Certain moments create a candidate directly, without waiting for the thinker. The
thinker (or Codex at compose time) only words it. Each moment carries the facts she
may use (duration, subject, time of day) and nothing invented.

| Moment | When | What she wants to know | Value |
|---|---|---|---|
| Back after absence | return after ≥ 20 min away (idle or locked) | where he was, how it went | 0.75 |
| Back after a long absence | ≥ 6 h, or the first return of the day | a fitting hello + what he got up to | 0.7 |
| Surfaced from a session | a video/game session of ≥ 20 min ends and he is at the desktop | how it was | 0.6 |
| New subject | a subject she has never seen | what it is / why he likes it | 0.5 |
| Working on her | a coding session whose subject is the Stella project | what he is changing | 0.55 (tuned so it can surface on its own) |

Values feed the existing urge (`pull = value × weight × novelty × 2`, threshold 1).
The thresholds and values are starting points; the builder may tune them, documenting
why. Absences under 20 min create no moment. While a video/game session is running
she does not speak about it (she can still speak about other things when not in
fullscreen or Gaming mode).

### 4. Knowledge gaps

- New store table `gaps`: a question about him (≤ 160 chars), the subject it is about,
  value, status (`open | asked | answered | dropped`), created/asked/answered times.
- The thinker outputs gaps alongside candidates; moments create gaps too.
- An open gap is a candidate; asking it marks it `asked`. A gap is not asked twice
  unless he deferred it ("later").
- When he answers (a reply to her line), the answer is given to the thinker as
  "answer to <gap>" and the gap becomes `answered`.
- Dismissal of a gap's topic drops the gap.

### 5. Answers become knowledge

- An answer produces told beliefs as today, plus a **told event** with structure:
  `{ text, about: 'absence' | 'session' | 'preference' | 'other', activity?, from?, to? }`.
  For an absence answer, `from`/`to` are the away period. This is the training data
  for slice 2b.
- Beliefs may carry an optional `subject` link so follow-ups can find them.
- Follow-ups: when a moment fires about a subject or time slot he has answered about
  before, the candidate includes that belief so the line can build on it ("Back from
  the gym?"), phrased as a guess, never as a fact.

### 6. Her priorities (curiosity about him first)

- Thinker prompt: "Your first interest is the owner: what he is doing, what he likes,
  what you do not know yet. Your own interests come last."
- Candidates about her own interests get value 0.3 (pull 0.6, below threshold alone).
  At most one in five of her spontaneous lines may be about her own interests
  (designer's call; tracked in memory over the last 5 lines).
- The existing night-market topics are not special-cased; the new priority handles them.

### 7. Using what she knows in chat

`currentContext` gains `whatStellaKnows`, within the existing `promptBudget`:
- current subject and session (what he is doing now),
- top 15 beliefs by confidence and recency, with how she learned each (told / inferred),
- open gaps (so the brain may ask naturally if it fits),
- suppressed topic labels (so the chat brain does not bring them up either).
Gated by `memoryEnabled` and `memoryRecall` like personal memory.

### 8. Slice 1 carry-overs

- **Grounded project questions:** open grounded-curiosity inquiries (any `next_step`)
  are fed to the thinker as possible gaps about his project; they no longer need
  `ask_later`. The thinker decides whether to turn one into a question.
- **"That's wrong" / "eso no es cierto":** each spoken line records the belief ids it
  used. A correction reply to that line forgets those beliefs (with the existing
  tombstone rule) and records a told correction if he says what is right.
- **Failure backoff:** when composing fails with both models (not a decline), the
  candidate gets a 3-minute retry backoff, doubling up to 30 min.
- **Separate Codex client:** the mind's composer gets its own `CodexBrain` instance so
  cancelling a mind line never cancels interest collaboration.
- **Live-check gap:** verify by test that "olvídate de eso" as a reply to her line
  dismisses (the owner's live check did not record a dismissal).

## Settled after builder review (designer's calls, owner may override)

- **Answers and gaps.** Each spoken line carries at most one gap or moment. An answer is
  a reply that slice 1 already ties to her line (matching `replyTo`, or the short
  standalone rule); the code, not the thinker, links it to that line's gap. No reply
  within the 10-minute window, or a reply on another subject, counts as ignored: the
  gap goes back to `open` once, and is `dropped` after a second ignore. "Later" keeps it
  `open` with no penalty.
- **Absence and moments.** Away starts when idle ≥ 5 min or the PC locks/suspends, and
  ends at the first input after. `awaySince` is persisted in the store, so an app
  restart during an absence still produces the return moment. "First return of the
  day" means the first return after 04:00 local time. When several moments fire at
  once, only the highest-value one becomes a candidate; the others are dropped. A
  session ends at the start of the idle period or lock that interrupts it, and that
  time is not counted in its duration.
- **Privacy toggles still apply.** Titles are recorded only when `contextTitles` is on,
  and activity only when `contextForeground` is on. In Gaming mode the mind does its
  own minimal foreground read (app + title) under those same toggles, because
  `pcContext.snapshot` is unavailable there.
- **First run after upgrade.** Old events have no subject and are not backfilled. The
  "new subject" moment fires at most once per hour, so the first day doesn't produce a
  burst.
- **"Working on her."** This means the selected project in goals if one is set,
  otherwise a project subject named "Stella" (case-insensitive) taken from the
  editor/terminal title.
- **Chat budget.** `whatStellaKnows` has its own cap of 1500 bytes, separate from the
  owner's `promptBudget`, which keeps governing personal memory. Beliefs are trimmed
  first, then gaps. Suppressed labels are given with "never bring these up", and open
  gaps with "ask at most one, and only if it fits the conversation".
- **Correction and dismissal detection.** Both are handled by the local reaction
  classifier (a new `correction` class with EN/ES phrases such as "that's wrong",
  "eso no es cierto", "no es así"). No extra model call.
- **Own-interest cap.** Counted over the last 5 lines she actually said, persisted in
  the store.
- **Failure backoff.** Per candidate, 3 min doubling to 30 min, reset when a line for
  that candidate is composed successfully.

## Delivery

One PR into the stacked branch chain (`feature/stella-curiosity` → `development`
after PR #18 merges). Owner live check, focused on: coming back after an absence,
watching a show then surfacing, working on Stella, and asking her "what do you know
about me?".

## Left to the builder

- Subject extraction rules and their test fixtures; the sensitive-site list.
- Exact moment thresholds and values within the ranges above, with reasons.
- Gap table schema details; thinker prompt wording within the stated priorities.
- How `whatStellaKnows` is trimmed to the budget.
