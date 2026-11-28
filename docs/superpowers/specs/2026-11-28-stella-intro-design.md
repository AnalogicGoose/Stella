# Stella wake-up intro + UI sounds — design

Date: 2026-11-28 · Branch: `feature/stella-intro` (off `development`) · Status: draft for owner approval

## Why

The Capri → Stella redesign is done except for one piece: the start-up intro. Today Stella has no intro
of her own. At launch she plays the same 0.6 s unfold she uses when coming back from a game (`materialize`
→ `unfold`, `src/renderer/js/stella/fold.js`). The owner wants starting her to feel like **she is waking up,
like a system starting**: short but cool, every launch.

While at it, the owner wants a few low UI sounds "to add life to the UI", and two start-up behaviours fixed.

## Goals

1. **Wake-up intro "Powering on"** (owner picked mockup A, `.superpowers/brainstorm/1059-1795892016/content/intro-wake.html`),
   about **1.8 s**, drawn live by her real renderer, at every visible launch.
2. **Intro sound "Power-on"** (owner picked option 1, `intro-sound.html`), timed to each step of the animation.
3. **UI sounds** (owner approved the set as heard in `ui-sounds.html`) for: left-click menu opening, picking
   Chat, picking Voice, sending a chat message, done listening → thinking, control room opening, a control-room
   setting turned on / off.
4. **She always starts awake and active:** away mode (put away) and game mode never carry over a restart.
5. **"Start with Windows" stays off by default** (it already exists in the control room).

## Non-goals

- Changing her quick unfold after games / fullscreen (stays 0.6 s), or the away-mode curl.
- Changing the existing `blip` while she types an answer (owner: keep as is).
- Any spoken greeting during the intro. The first-launch welcome stays as it is.
- New art files or pre-rendered video: everything is drawn by the renderer.

## Anti-goals (a failure even if it works)

- An intro that feels long or gets tiring on daily launches (keep it ≈1.8 s, no waiting on it).
- UI sounds that are noticeable or nagging: they must sit well under her normal cues; control-room ones the quietest.
- A different look from her live self (the intro must end exactly in her normal idle state, no jump).

## Approaches considered

- **A · A dedicated wake timeline (picked).** New `stella/wake.js`, installed on Stella's prototype like
  `rest.js` / `fold.js`. One 0..1 progress value passed to `buildScene` (like `fold` and `curl`), read by each
  part of her. Matches the mockup closely; the whole intro lives in one place, easy to tune. Moderate new code + tests.
- **B · Chain existing moves** (unfold, then doublePulse, scan, chime, flare). Less code, but cannot draw the ring
  around or light the blades one by one: reads as "unfold plus gestures", not powering on. Rejected.
- **C · Pre-rendered video/sprite.** Doesn't match her live drawing at every size, brings art files back. Rejected.

## The intro, step by step

Progress `p` = 0..1 over `WAKE_MS = 1800`. Step windows (from the approved mockup, `TL.boot`):

| p | Step | What changes in the scene |
| --- | --- | --- |
| 0 – 0.26 | **Ember beats twice** | Only the bright center point (`scene.point`) shows, 25 % → full on two beats (≈ p 0.08 and 0.2), growing slightly on each beat. |
| 0.22 – 0.40 | **Inner light flickers on** | The globe's heart fades in with a short flicker (a couple of dips, not random per frame in tests). |
| 0.20 – 0.50 | **Scan** | Globe dots are revealed top → bottom behind a bright scan line. The globe already has a `scan` field; extend it (or add a `reveal` field) so dots below the line are hidden. |
| 0.32 – 0.45 | Ember fades into the heart | |
| 0.45 – 0.66 | **Ring draws itself** | New ring field `arc` (0..1): the ring is stroked from the top clockwise, with a small bright head at the drawing end. |
| 0.62 – 0.86 | **Blades shoot out** | Blade/stick `rOut` grows from `rIn` with an overshoot (back-ease, peak ≈ +10 %); each of the 8 pieces' alpha switches from dim (0.15) to full one after another, blade, stick, blade, stick… (LEDs blinking on). |
| 0.78 – 1.0 | **Dots drift in** | Swarm dots fade in and move out from the ring to their places. |
| ≈ 0.86 | **Flash** | Short glow boost on ring, blades and heart. |
| 0.84 – 1.0 | **Spin-up, then settle** | Blade/stick/globe turn gets an extra eased push (≈ 1.4 rad), then her normal clock continues: no jump at p = 1. |

At p = 1 the scene must equal her normal idle scene (all intro fields neutral). After the intro she is a normal
idle Stella (wandering, clickable).

**Where it runs:** `app.js` entrance (`src/renderer/js/app.js:556`) calls a new `stella.wakeUp(spot)` instead of
`materialize`. The `--dev` `intro` command (`app.js:522`) also calls `wakeUp`, so it can be replayed while tuning.
`Stella.intro(spot)` (`stella.js:245`) points at it too. `materialize` / `unfold` stay for game & fullscreen returns.

**Edge cases**
- **Reduced motion:** she simply fades in (like the existing reduced fold), wake sound still plays once.
- **Fullscreen app or game running at launch:** no intro, she stays hidden as today; when she shows again she
  uses the normal unfold.
- **Clicked / dragged during the intro:** the intro finishes instantly (jump to p = 1) and the click works normally.
- **Window hidden / no WebGL2:** skip straight to the end state (same rule as `foldTo` when unseen).
- **Talk menu, wandering and speaking are held until the intro is done** (it's only 1.8 s).

## Sounds

All synthesized in `src/renderer/js/voice.js` with the existing building blocks (`bell`, `tone`, `air`, `dust`),
starlight palette, D lydian, through the soft echo. Each new cue is added to `CUES`, listed in `docs/SOUNDS.md`,
added to `tools/sound-lab.html`, can be replaced by a custom file named after it, and follows mute/volume.
Exact recipes are the ones the owner heard (copy from the mockup files).

| Cue | When | Level (peak) | Recipe (from the mockup) |
| --- | --- | --- | --- |
| `wake` | Intro start, timed to its steps (heartbeat thumps at the beats, rising air + dust during the scan, 74-78-81-85 climb with the ring, 8 tiny pings with the blade LEDs, 86+93+78 chord + low D + dust at the flash) | her normal level (≈ .05–.085) | `intro-sound.html` → `SOUNDS.power` |
| `menu-open` | Left-click: the two talk buttons appear (`TalkMenu.show`) | low (≈ .03) | `ui-sounds.html` → `menuOpen` |
| `pick-chat` | Chat button chosen | low (≈ .035) | `pickChat` |
| `pick-voice` | Voice button chosen | low (≈ .03) | `pickVoice` |
| `send` | You send a chat message | low (≈ .028) | `send` |
| `heard` | She stops listening and starts thinking (voice call goes `listening → thinking`, and a "Hey Stella" request is handed over) | low (≈ .032) | `heard` |
| `room-open` | Control room window opens | lowest (≈ .018) | `roomOpen` |
| `toggle-on` / `toggle-off` | Any on/off switch in the control room (incl. tiles like Gaming, and the mute button) | lowest (≈ .015) | `toggleOn` / `toggleOff` |

The `wake` sound is scheduled against the intro's own duration: the timings are `p × WAKE_MS` from the moment
the intro starts. The `wake` motion name already exists in `motions.js` (a scale pulse used by `stella.wake()`);
the new sound cue is separate. If `MOTION_CUES` maps motion `wake` to a sound, keep that behaviour unchanged; name
clashes are for the builder to avoid (e.g. cue `wake-up`) — only the owner-facing behaviour matters.

**When the intro is cut short or skipped** *(builder's call, owner may correct)*: the `wake` sound goes through its
own stoppable gain bus. A click/drag mid-intro fades it out in ≈150 ms as the picture jumps to the end, so a
following `menu-open` never lands on the big flash chord. If the intro is skipped from the start (fullscreen app at
launch, hidden window, no WebGL2), the sound never starts. Reduced motion: it plays once with the fade-in.

UI sounds don't play while she is speaking aloud (same rule as motion cues), and the same cue never stacks faster
than `MIN_GAP`. *(Builder's call:)* this rule applies to the overlay only; the control room plays its (quietest)
sounds regardless, so no speech state has to travel to that window.

**Control room sounds:** the control room (`settings.html` / `settings.js`) is its own window with no audio today.
It gets its own `Voice` instance (same module, so custom files and the palette are shared), configured from the
config it already loads (`muted`, `volume`) and updated when they change. `room-open` plays once when the window
is shown; toggles play on user changes only (not when the page re-renders from config).

## Start-up behaviour

- **Away mode doesn't survive a restart.** `config.load()` in `src/main/config.js:75` already forces
  `gamingMode: false`; do the same for `visible: true`, so the renderer never calls `stowNow()` at boot
  (`app.js:557`). Put away keeps working while she runs. Update the comment and the guide/README text that says she
  starts resting if she was put away.
- **Game mode** already starts off: keep, and cover by a test.
- **Start with Windows:** already a control-room switch (`settings-schema.js:144`, `app.setLoginItemSettings`).
  Nothing turns it on by itself; add a test that a fresh config / first run never enables login start.

## Testing

- Unit tests for `wake.js`: scene at p = 0 shows only the point; ring `arc` grows in its window; blade alphas light
  in order; p = 1 equals the normal idle scene; reduced motion → fade; click mid-intro finishes it.
- Sound tests (extend `tests/stella-sounds.test.js`): every new cue exists in `CUES`, plays without error on a fake
  AudioContext, UI cue peaks below the normal cues and control-room peaks lowest.
- Config tests: `visible:false` and `gamingMode:true` saved → both reset on load.
- `npm test`, `test:stella`, `test:desktop` green (known pre-existing failures noted in memory stay as they are).
- Live check by the owner: launch from the desktop shortcut and watch/hear the intro; click her, pick chat/voice,
  send, voice call, open control room and flip switches.

## Left to the builder

- Exact field names in the scene (`arc`, `reveal`, `led`…) and how the scan reveal is done in the globe painter.
- Exact cue names if `wake` clashes with existing motion names.
- How the flicker is made deterministic for tests.
- Where exactly in voice-call / wake-listener code the `heard` sound hooks in, as long as it plays once per request,
  right when listening ends.
- Updating `docs/SOUNDS.md`, `docs/STELLA.md`, and the README "What's next" (the intro is no longer upcoming).
