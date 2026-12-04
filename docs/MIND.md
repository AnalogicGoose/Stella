# Stella's mind

Stella has a persistent local mind. It replaces the old timed check-ins: there is
no 5–15 minute schedule, no daily topic budget and no hourly reflection limit.
She speaks when something real is on her mind and you are reachable, and she
learns from how you react.

The mind keeps its own database on your PC. Design background is in
[the design spec](superpowers/specs/2026-12-01-stella-mind-design.md). This page
describes what the code does today (slice 1 plus curiosity, slice 2a).

## What she records

Compact, timestamped events in `%APPDATA%\Stella\mind.sqlite`:

- **Presence**: you went away (idle for five minutes or more), you came back,
  and Windows lock, unlock, suspend and resume. Quitting Stella (for example a
  shutdown overnight) also starts an absence, which ends with your first input
  after the next startup.
- **Activity**: which app is in front, a coarse category (coding, browsing,
  video, music, chat, gaming or other) and a short subject (for example the
  project, show or site). A leading notification count such as "(3)" is not
  part of the subject, and a PowerShell prompt title ("PS C:\dev\Stella>") gives
  the folder. In Gaming mode, an app with no known category is recorded as
  gaming (the game you are playing). With the Titles switch on, the window title is stored
  too, capped at 200 characters. A new event is written whenever the subject
  changes, not only the category.
- **Sessions**: consecutive activity on one subject, with its start, end and
  duration. A session ends when the subject changes, you go away, or the PC
  locks. Sessions shorter than a minute are not recorded.
- **Talk**: metadata only. Who spoke, which topic, how you reacted, how long you
  took, and a word count of what you said.
- **Told**: your answers to her questions, one event per answer. An answer is
  stored with what it is about (an absence, a session or something else), its
  subject, the away period for an absence, and the session's start, end and
  category for a session. A sensitive answer (passwords, health, money) is never
  stored as a told event. Told beliefs do not add events of their own.

She also keeps **topics** (things she could bring up, each with a weight that
rises and falls with your reactions, and a suppressed flag) and **beliefs** about
you (short statements with a confidence and a source: told or inferred).

She never records transcripts or page contents. Window titles are stored only when
the Titles switch is on. Titles from banking sites, password managers and
private or incognito browser windows are never stored (nor used for a subject):
only the app and category are kept for those windows. The guard matches
bank-related words and a few payment services (bank, banco, PayPal, Revolut,
BBVA, Santander, Nubank, Mercado Pago, Wise), the words InPrivate, incognito
and private browsing, and the password managers 1Password, Bitwarden, KeePass,
LastPass, Dashlane and Proton Pass, both as apps and as browser tabs (web
vaults). It is deliberately conservative and is not a complete list.
What you say is handed to the local thinker as context for a thought, but only
its word count is stored as an event.

## Privacy switches

The mind only runs while **Memory** (`memoryEnabled`) is on. It also needs the
companion switches (Start conversations, Companion check-ins, agent) to be on.

| Switch | Effect |
|---|---|
| `memoryEnabled` | Off: nothing is observed, thought or said by the mind. |
| `contextEvents` | Needed to notice that you went idle and came back (away and return). Windows lock, unlock, suspend and resume are recorded without it. |
| `contextForeground` | Needed to record app and activity category. Presence is recorded without it. |
| `contextTitles` | Lets the window title help pick a category and a subject, and lets the title be stored (except for the sensitive windows above). Off: no titles are read or stored. |

Natural-language memory commands ("remember…", "recuerda…", "forget #3",
"olvida…", "edit memory…") go to personal memory and are never handed to the
thinker. Beliefs that mention passwords, PINs, tokens, addresses, health,
medical, bank or salary details (English or Spanish) are dropped before they are
stored, and the thinker is told never to record them. Health covers doctors,
hospitals, dentists, therapy, pharmacies, clinics, psychologists and
psychiatrists (also in Spanish, with or without accents). The same check applies
to subjects: a sensitive subject (or a sensitive window title) never becomes a
moment or a gap, and is not shared with chat as what you are doing now.

Events older than 120 days are pruned (checked once a day). Gaming mode and
fullscreen stop her from speaking but not from recording what happens: in Gaming
mode she still notes the game and stays silent.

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

A thought sees recent events, the session you are in now, her top topics,
suppressed topics (off-limits), current beliefs (the 40 strongest, by
confidence and then recency), her open questions about you (up to ten) and your
project's open inquiries (up to five). It can produce up to three things she
might say (a question, an offer, something to share, something she wants to do
with you, or a reaction), up to three knowledge gaps and up to three beliefs. A belief that only rewords one she already holds (word
overlap of 0.9 or more) is skipped.

Away is judged from input idle time (five minutes) and from Windows lock and
suspend. Idle does not count as away while a video or game session is running,
a fullscreen window is active or Gaming mode is on, so watching or playing is
not an absence. A windowed video (not fullscreen, not Gaming mode) is the
exception after 90 minutes of idle: then you count as away from the moment the
idle started, and the video session ends there.

Thinking pauses while you are talking to her, while she is speaking, while a
reply window to a spoken check-in is open, during fullscreen and in Gaming mode.
Starting Gaming mode or fullscreen also aborts a thought that is already running.

Besides thoughts, the mind picks up things that already exist: interests you
already have, saved project goals with a next step, and open project
inquiries. Project inquiries are fed whatever their next step; the urge and
the composer decide whether to ask. A project inquiry has value 0.6, a saved
goal 0.55 and an interest 0.3 (pull 0.6, below the threshold on its own).

## How she decides to speak

Every candidate topic adds a pull that fades with a 20 minute half-life. The pull
combines how valuable the thought seemed, the topic's weight (learned from your
reactions) and how recently she raised it (a topic she just raised is much less
attractive, recovering over a day). When the strongest pull crosses the threshold,
and you are reachable, she speaks it.

The only built-in spacing is a guard: she will not start a new line within 45
seconds of her previous one. There is no daily limit.

**Owner first.** Her first interest is you: what you are doing, what you like
and what she does not know about you yet. Her own interests come last. At most
one of her last five spoken lines may be about her own interests (an interest,
or a thought close to one's label or question, with embedding similarity of 0.75
or more); when the
cap is reached those candidates wait in the urge and other candidates are picked
instead. She also never raises a video or game session while it is still
running.

She speaks only when none of these hold: the session is locked or suspended,
a fullscreen window is active, a voice or text conversation is open, she is busy
with something else, the overlay is hidden, you have been idle for five minutes,
or Gaming mode is on. Saying "not now" or "later" to her line also holds her back
for ten minutes. After she asks you something (a gap or a moment), she says
nothing new until you answer or ten minutes pass, so one question is never
buried under the next.

**Wording.** The line is composed by Codex first. If Codex fails or is
unavailable, the local `qwen3.5:9b` model writes it, so she stays present. She
sees her recent lines and stays silent rather than repeat herself. When the
model chooses silence or a near-repeat, that topic leaves the queue and is not
composed again for 30 minutes. Wording uses its own Codex client, separate from
interest collaboration, so cancelling one never cancels the other. If both Codex
and the local model fail, the candidate stays but is skipped for 3 minutes,
doubling after each further failure up to 30 minutes. Wording gives up after 45 seconds, and stopping
her (Gaming mode, fullscreen, `/mind reset`) aborts a line being composed without
falling back to the local model. Her voice comes from the persona in
`personality.js`.

**Why.** Ask "Why did you bring that up?" within 15 minutes of a line and she
tells you the reason.

## How reactions teach her

Your reply to something she raised is classified:

| Reaction | Effect |
|---|---|
| Engaged | The topic's weight goes up. |
| Short (three words or fewer) | Weight goes down. |
| Ignored (no reply within 10 minutes, or she says something else first) | Weight goes down. The question goes back to open once; asked twice and ignored again, it is dropped. |
| Later ("not now", "ahora no", "plus tard"…) | The topic is set aside and she waits ten minutes. It carries no penalty, and a question it answered goes back to open without counting as asked. |
| Correction ("that's wrong", "eso no es cierto"…) | The beliefs her line built on are forgotten and she learns what is right (see Corrections). |
| Dismissed | The topic is suppressed for good. |

A message counts as a reply to her line when it answers that line (it carries
the line's reply id, as a voice or chat reply to her line does). A reply is fully
classified. "Stop bringing that up", "ya basta" and similar phrases dismiss
anywhere in a reply; "drop it", "forget that", "no me interesa" and similar
phrases dismiss only in a reply of six words or fewer. A negated phrase ("don't
forget it", "no olvides eso") is never a dismissal. "Later" counts only when the
reply is just a later phrase ("not now", "ahora no", "plus tard", "I'm busy"), so
"see you later!" or "I was busy all day" are ordinary replies.

Within ten minutes of her line, a message that does not answer it is ordinary
conversation, unless the whole message is a short dismissal or later phrase of six
words or fewer ("forget that", "olvídate de eso", "not now", "ahora no"). Slash
commands are never reactions. Dismissals and "later" end the voice turn; she
acknowledges once in text.

Dismissal covers English, Spanish, Portuguese (including "esqueça"/"esquecer")
and French. Topics that are near duplicates (embedding similarity of
0.9 or more) are suppressed along with it, and each one is listed so you can see
what was caught. If a suppressed topic (the one you dismissed or one caught with it) came from an interest or a project question, that
interest or question is dismissed too. Dismissal needs no confirmation.

## Curiosity

Slice 2a lets her be curious about you in a reliable way. She asks after
sessions, not during them.

### Moments

Certain moments create a candidate directly, without waiting for the thinker. The
thinker or Codex only words it, using the facts of the moment and nothing
invented.

| Moment | When | What she wants to know | Value |
|---|---|---|---|
| Back after an absence | you return after 20 minutes or more away (idle or locked) | where you were and how it went | 0.75 |
| Back after a long absence | 6 hours or more, or your first return since 04:00 | how you have been and what you got up to | 0.7 |
| Surfaced from a session | a video or game session of 20 minutes or more has ended and you are at the desktop | how it was | 0.6 |
| New subject | a video, game or coding subject she has never seen, once you have stayed on it for 10 minutes; at most one an hour | what it is and what you like about it | 0.5 |
| Working on her | a coding session on the selected project, or on Stella when none is selected | what you are changing | 0.55 |

Values feed the urge (pull is value x topic weight x novelty x 2, threshold 1).
The working-on-her moment is 0.55 so it can surface on its own, since you asked
her to notice when you work on her. Absences under 20 minutes create no moment.
Return moments fire for every real absence, not once a day; repeats are avoided
by fresh wording and by what she recently said. The composer gets the moment's
facts with the local weekday and time and the minutes involved, never raw
timestamps. Moment topics are not listed in "what's on your mind" and are not
given to the thinker as topics. Only the strongest moment fired
since the last run becomes a candidate. If you went away during a video or game
session, her question about it waits until you are back.

She does not speak about a video or game session while it is running, and
Gaming mode and fullscreen still keep her silent.

### Gaps

A gap is a question about you (up to 160 characters) with a subject, a value and
a status: open, asked, answered or dropped. The thinker produces gaps, and each
moment creates its own gap per occurrence, at the moment its line is spoken.

- An open gap is a candidate. Asking it marks it asked. One gap is asked per line.
- Your reply decides what happens next. An engaged or short reply answers it.
  "Later" has no penalty and reopens it. Ignored, it reopens once; ignored after
  being asked twice, it is dropped. A dismissal drops it.
- A moment's question that was ignored is dropped after 24 hours, since its
  moment has passed. Moment gaps are deleted after 7 days; answered and dropped
  gaps after 120 days, like events.
- Moment questions are not shared with chat; only the thinker's open gaps are.

### How answers become knowledge

When you answer a gap, the answer goes to the thinker as an answer to that
question, and it records what you told her as told beliefs. One told event with
structure is stored as well: the text, what it was about (absence, session or
other), the subject, when you left and returned for an absence, and the
session's start, end and category for a session. A sensitive
answer is never stored as a told event, and sensitive beliefs are dropped as
before. This is the training data for the later rhythm network.

Told beliefs from an answer are linked to what was asked, so later moments can
build on them: a moment about the same subject, or a return at about the same
hour on the same weekday as an absence you described, hands up to two such
beliefs to the composer. She words them as a guess ("Back from the gym?"), never
as a fact. A belief you have forgotten since is not used.

### Corrections

If you reply to a line that built on something she believed with "that's wrong",
"not quite", "eso no es cierto" and similar short phrases, she forgets the beliefs
that line used (they are tombstoned and not re-learned from the same text),
reopens the question and lets the thinker learn what is right. She answers
"Got it, I had that wrong." in text. If the correction goes on with the real
answer ("eso no es cierto, fui a clase"), she forgets those beliefs and takes
the rest ("fui a clase") as your answer to her question, with its told event.
The thinker is always told which question and subject a correction is about.

### What chat knows

Her normal chat gets a `whatStellaKnows` block: the session you are in now (with
how many minutes it has lasted; a sensitive subject is left out), her 15 strongest beliefs (marked told or
inferred), her open thinker questions (with a note to ask at most one, and only
if it fits) and the labels of suppressed topics (never to be brought up). It has
its own 1500-byte cap, separate from the chat prompt budget: beliefs are trimmed
first, then questions, then the oldest suppressed labels. It is sent only when
there is something to share, and only while Memory and memory recall are on.

## Asking about her mind

Natural questions work in English and Spanish: "What's on your mind?" ("¿En qué
estás pensando?") shows her strongest topics, and "What do you know about me?"
("¿Qué sabes de mí?") lists her beliefs about you (the 20 strongest, with ids).

| Command | What it does |
|---|---|
| `/mind` | Her top topics and her beliefs. |
| `/mind suppressed` | Suppressed topics, with the topic each one was caught alongside. |
| `/mind restore <id>` | Un-suppress a topic and any topics suppressed because of it. Only the mind topic comes back: an interest or project question dismissed with it stays dismissed. |
| `/mind forget <id>` | Forget one belief (ids are shown by "What do you know about me?" and `/mind`). It is never re-learned from the same text. |
| `/mind reset` | Clear her mind: events, topics and beliefs (including the suppressed list). |

`/memory delete-all` also resets the mind.

## What is not done yet

- **No rhythm or reaction neural networks** (slice 2b). The structured told
  events are collected for them.
- **No control-room view of her mind.** Use `/mind` for now.
- **No evolving self.** Her character does not change with what she learns.
- **No new self-chosen interests.** Nothing creates fresh interests. Existing
  interests still feed the mind and obey [COMPANION-INTERESTS.md](COMPANION-INTERESTS.md).
- **"Build together" is not offered from her lines.** A line she raises from an
  interest does not start interest collaboration.

## Code

`src/main/mind.js` (events, topics, speaking), `mind-thinker.js` (local thoughts),
`mind-urge.js` (pull and threshold), `mind-voice.js` (Codex then local wording),
`mind-reactions.js` (reaction classes), `mind-store.js` (SQLite), `mind-embed.js`
(similarity), `mind-activity.js` (activity category, subject and the sensitive-title
guard), `mind-moments.js` (sessions and moments).
