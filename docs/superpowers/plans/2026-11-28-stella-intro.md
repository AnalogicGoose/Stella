# Stella wake-up intro + UI sounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stella wakes up with a 1.8 s "powering on" intro and its own sound at every visible launch. She gets low UI sounds in the overlay and the control room. She always starts awake (never put away, never in game mode).

**Architecture:** A new `stella/wake.js` holds two things. The first is a pure timeline (`wakeLook(p)` → intro fields). The second is a mixin on Stella's prototype, like `rest.js` / `fold.js`, that runs it. `buildScene` takes an optional `wake` look and shapes the point, heart, globe reveal, ring arc, blade growth and LEDs, dots and flash from it. The painters learn two new fields: `ring.arc` and `globe.reveal`. Sounds are new cues in `voice.js`. The intro cue goes through a stoppable bus. The control room gets its own `Voice` instance.

**Tech Stack:** Electron, ES modules in the renderer, Canvas 2D + WebGL2 painters, Web Audio, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-28-stella-intro-design.md`. The approved mockups (exact timings and sound recipes) are in `docs/superpowers/mockups/2026-11-28-intro/` (`intro-wake.html` → `TL.boot`, `intro-sound.html` → `SOUNDS.power`, `ui-sounds.html` → `CUES`).

## Global Constraints

- Intro length `WAKE_MS = 1800`. Step windows are exactly the ones in the spec table / mockup `TL.boot`.
- At p = 1 the scene equals her normal idle scene: no jump in size, alpha or angle.
- The quick unfold after games/fullscreen stays `materialize`/`unfold` (0.6 s). Away-mode curl is unchanged.
- The existing `blip` is unchanged.
- Sound levels (peaks): `wake-up` at her normal level (≈ .05–.085). Overlay UI cues are low (≈ .028–.035). Control-room cues are lowest (≈ .011–.018). Recipes are copied from the mockups.
- New cue names: `wake-up`, `menu-open`, `pick-chat`, `pick-voice`, `send`, `heard`, `room-open`, `toggle-on`, `toggle-off`. (`wake` is already a motion name, so the intro cue is `wake-up`.)
- Every cue follows mute/volume, can be replaced by a custom file of the same name, and is listed in `docs/SOUNDS.md` and `tools/sound-lab.html`.
- Overlay UI cues are played with `{ ambient: true }`, so they stay quiet while she speaks aloud. Control-room cues ignore her speech.
- `tests/stella-name.test.js` bans the word "Capri" in every tracked file, test titles included.
- Known pre-existing failures that stay as they are: `smoke-electron --fullscreen-only` "lost native input state", `test:windows-desktop`, `test:foreground-priority`.

## Review Focus

- **Click, drag or right-click on her mid-intro:** the intro jumps to its end at once and the click works. The wake sound fades out in about 150 ms (Task 3, Task 4 tests).
- **A fullscreen app or game running at launch:** no intro and no wake sound. She stays hidden, and the later return uses the normal unfold (Task 3 test).
- **Muted at launch:** the intro plays silently. `stopWake()` with no bus doesn't throw (Task 4 test).
- **The control room redraws from a config update** (a change from the tray, or a patch result): no toggle sound. Only a user `change`/click plays one (Task 6 test).
- **Put away (Ctrl+Alt+C) pressed during the intro:** the intro finishes first, then she curls up normally, never stuck half-drawn (Task 3 test).

---

### Task 1: She always starts awake; Start with Windows stays off

**Files:**
- Modify: `src/main/config.js:70-80` (load), `src/renderer/js/app.js:556-558` (entrance)
- Test: `tests/startup-state.test.js` (new)

**Interfaces:**
- Produces: `freshRun(saved: object) -> object` exported from `src/main/config.js`. It returns `{ ...saved, gamingMode: false, visible: true }`.

- [ ] **Step 1: Write the failing tests** in `tests/startup-state.test.js`:
  - `freshRun({ gamingMode: true, visible: false, volume: .5 })` deep-equals `{ gamingMode: false, visible: true, volume: .5 }`. Require `config.js` with an `electron` stub via `Module._load` override, or move `freshRun` into an electron-free module `src/main/fresh-run.js` and re-export it (preferred, simpler).
  - `DEFAULTS.visible === true` and `DEFAULTS.gamingMode === false`.
  - A source scan: in `src/main/main.js`, `setLoginItemSettings` appears only inside the `'startup'` action case, and no code passes `openAtLogin: true` literally. This means login start can only be turned on from the switch.
  - A source scan: `src/renderer/js/app.js` no longer calls `stowNow()` in the entrance block.
- [ ] **Step 2: Run** `node --test tests/startup-state.test.js`. Expected: FAIL (`freshRun` is not defined).
- [ ] **Step 3: Implement.**
  - `src/main/fresh-run.js` exports `freshRun`. In `config.load()` use `cache = freshRun({ ...DEFAULTS, ...migrated })`, and persist when `saved.gamingMode === true || saved.visible === false`. Update the comment to "always begin a fresh run awake and active".
  - In `app.js`, the entrance becomes `await stella.wakeUp(knownAnchor ? stella.anchor : stella.spot('post'))`. Until Task 3 lands, keep `materialize` there and only drop the `stowNow` branch.
- [ ] **Step 4: Run** `node --test tests/startup-state.test.js` and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `fix: Stella always starts awake (away mode no longer survives a restart)`.

### Task 2: The wake look in the scene and painters

**Files:**
- Create: `src/renderer/js/stella/wake.js` (timeline part only in this task)
- Modify: `src/renderer/js/stella/scene.js` (`buildScene`), `src/renderer/js/stella/body-painter.js` (ring arc + head), `src/renderer/js/stella/globe.js` (reveal uniform)
- Test: `tests/stella-wake.test.js` (new), extend `tests/stella-scene.test.js` if it already builds scenes

**Interfaces:**
- Produces:
  - `WAKE_MS = 1800`
  - `wakeLook(p: number) -> WakeLook | null`. It returns `null` for p ≥ 1.
  - `WakeLook = { point: {alpha, size}, heart, reveal, arc, grow, leds: number[8], dots, flash, spin }`. All values are numbers. `leds` are in draw order blade0, stick0, blade1, stick1, …
  - `buildScene({ …, wake = null })` applies a `WakeLook`. With `wake: null` its output is byte-identical to today's.
  - Scene additions: `ring.arc` (0..1, default 1), `globe.reveal` (−1 off, else 0..1 line position top→bottom).

- [ ] **Step 1: Write the failing tests** in `tests/stella-wake.test.js` (`loadRenderer('stella/wake.js')`, `loadRenderer('stella/scene.js')`):
  - `wakeLook(0)`: `point.alpha > 0`, `heart === 0`, `arc === 0`, `grow === 0`, every led 0.15 or 0, `dots === 0`.
  - The ember beats: `point.alpha` at p .078 and p .195 are both > the value at p .14 (two peaks).
  - `arc`: 0 at p .45, strictly increasing to 1 at p .66.
  - `grow` reaches a maximum between 1.05 and 1.15 inside .62–.86 (overshoot), and is ≈1 (±0.01) at p .86+.
  - LEDs light in order: for each i, the first p where `leds[i] === 1` is ≥ that for `leds[i-1]`.
  - `reveal` goes from 0 at p .2 to 1 at p .5. `flash` peaks near p .86.
  - `wakeLook(1) === null`. `wakeLook(0.999)` fields are within 0.02 of neutral (`arc` 1, `grow` 1, leds 1, `dots` 1, `heart` 1, `flash` ≈0, `point.alpha` 0).
  - Deterministic: two calls with the same p deep-equal each other. The heart flicker comes from fixed dips (at p .26 and .30, heart × 0.3), not `Math.random`.
  - Scene: `buildScene({...base, wake: wakeLook(0.5)})` has `ring.arc` in (0,1); its blade `rOut` is ≈ `rIn` (no growth yet). `buildScene({...base, wake: null})` deep-equals the current output (snapshot against a call without the key).
- [ ] **Step 2: Run** `node --test tests/stella-wake.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `wakeLook(p)`** in `wake.js` by porting `TL.boot` from `intro-wake.html`. Use the same `seg`/`out`/`back` helpers (`back` c1 = 2.2) and replace the `Math.random` flicker with the fixed dips. Map the 8 LEDs as the mockup does: blade k lights at `leds*8 > 2k`, stick k at `> 2k+1`. Lit = 1, unlit = 0.15, scaled by `clamp(grow*3)`.
- [ ] **Step 4: Apply it in `buildScene`.**
  - `point.alpha` and `point.r × size` override the fold point.
  - `globe.heart.alpha × heart`, `globe.scan = reveal` (reuse the bright band), `globe.reveal = reveal`.
  - `ring.arc = arc`. `ring.glow` gets `+ 0.3 × flash`.
  - Blades/sticks: `rOut = lerp(rIn, rOut, grow)` and `alpha × leds[i]`.
  - Dots: `alpha × dots` and `r` lerped from `ringR` by `out(dots)`.
  - `ambient + 0.1 × flash`.
  - `spin` adds to blade, stick and globe angles (blade/stick angle `+ spin`, globe yaw `+ spin × 1.6`).
- [ ] **Step 5: Painters.**
  - `body-painter.js`: stroke the ring from −π/2 to −π/2 + 2π·arc. While arc < 1, draw a small bright head (radius ≈ ring line width, colour `#fff4d8`) at the end.
  - `globe.js`: add a `uReveal` uniform (−1 off). In the vertex shader, multiply `a` by `smoothstep(line − 0.05, line + 0.05, …)` so dots below the line are hidden, using the same `mix(-1.2, 1.2, uReveal)` line as the scan.
- [ ] **Step 6: Run** `node --test tests/stella-wake.test.js tests/stella-scene.test.js` and `npm run test:stella`. Expected: PASS, with no visual change to existing checks.
- [ ] **Step 7: Commit** `feat(stella): wake-up look for the scene (ember, scan, ring draw, LEDs)`.

### Task 3: Running the intro (`wakeUp`)

**Files:**
- Modify: `src/renderer/js/stella/wake.js` (add `Wake` mixin + `wakeState`), `src/renderer/js/stella/stella.js` (install mixin, `stepWake` in `frame`, `wake` into `drawn`, `intro()`), `src/renderer/js/stella/drag.js` (pointerdown finishes the intro), `src/renderer/js/app.js:522-524,556-558`
- Test: `tests/stella-wake.test.js`

**Interfaces:**
- Consumes: `wakeLook`, `WAKE_MS` (Task 2). Voice `play('wake-up', { duration })` / `stopWake()` (Task 4). Call them with optional chaining, because test stubs only have `play`.
- Produces on Stella:
  - `wakeUp(spot) -> Promise<void>`: resolves when the intro ends, whether finished or cut short.
  - `finishWake() -> void`
  - `get waking -> boolean`
  - `get wakeLookNow -> WakeLook | null`
  - `wakeState() -> { q, start, reduced, waiters }`

- [ ] **Step 1: Write the failing tests** (`make()` helper copied from `tests/stella-rest.test.js`):
  - `wakeUp()` plays the `wake-up` cue once, at start. While running, the draws carry a scene whose `ring.arc < 1` partway. After `run(1800)` the promise resolved, `waking === false`, and the scene deep-equals a normal idle scene drawn at the same clock.
  - Spin continuity: the blade angle on the last intro frame vs the first frame after it differs by less than one frame of normal turn (the 1.4 rad push gets folded into `clock.blades/sticks/spin` at the end).
  - `finishWake()` mid-intro: the promise resolves on the next frame, `stopWake` is called on the voice (stub records it), and the scene is normal.
  - A pointerdown on her root mid-intro calls `finishWake()`.
  - `stella.hidden = true` (or `fullscreenProgress = 1`) before `wakeUp`: no `wake-up` cue, it resolves right away, and no intro fields are in the scene later.
  - Reduced motion: no intro fields. Opacity goes 0 → 1 over `WAKE_FADE_MS = 400`. The `wake-up` cue still plays once.
  - She doesn't wander while waking (`traveler.wander` is called with `false`).
  - `stow()` called during the intro: the intro finishes first, then the curl runs to `stowed === true`.
- [ ] **Step 2: Run** `node --test tests/stella-wake.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement the `Wake` mixin.**
  - `wakeUp(spot)`: if `stowed` resolve; place her like `materialize` does (`clampToView`, `foldTo(0, {instant:true})`).
  - If unseen (`hidden`, `fullscreenProgress >= 1`, `document.hidden`, no renderer, or `renderer.lost`), fall back to `materialize(spot)` with no sound.
  - Otherwise start `q` at 0, play `wake-up` with `{ duration: WAKE_MS }`, and return a promise.
  - `stepWake(dt, reduced)` runs once per frame after `stepFold`. It advances `q`; at q ≥ 1 it calls `endWake()`, which folds the spin offset into the clock and settles the waiters.
  - `wakeLookNow` returns `reduced ? null : wakeLook(q)` while waking.
  - Add `wake: this.wakeLookNow` to `this.drawn`. Add `!this.waking` to `calm`. Multiply `place()` opacity by `wakeOpacity` (reduced fade, else 1).
  - `stow()` while waking awaits the wake promise after calling `finishWake()`.
- [ ] **Step 4: Wire it.**
  - `Stella.intro(spot)` returns `this.wakeUp(spot)`.
  - `app.js`: the entrance and the `--dev` `intro` command call `stella.wakeUp(...)`.
  - `drag.js`: the root `pointerdown` calls `this.finishWake?.()` first.
- [ ] **Step 5: Run** `node --test tests/stella-wake.test.js tests/stella-rest.test.js tests/stella-controller.test.js` and `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(stella): she wakes up with a power-on intro at launch`.

### Task 4: The `wake-up` sound

**Files:**
- Modify: `src/renderer/js/voice.js`
- Test: `tests/stella-sounds.test.js`

**Interfaces:**
- Produces:
  - `Voice.play('wake-up', { duration: ms })` schedules the power-on recipe against `duration / 1000` seconds (default 1.8).
  - `Voice.stopWake(fadeMs = 150) -> void` fades the current wake bus to silence and drops it. It's a no-op when there's no bus.

- [ ] **Step 1: Write the failing tests:**
  - `'wake-up'` is in `CUES` and has a synth (the existing "every cue has a synth" test covers this once it's added).
  - With a fake `AudioContext` (record `createGain`/`createOscillator`/`start` calls; minimal stubs with `connect` returning the target, `setValueAtTime`, `exponentialRampToValueAtTime`, `linearRampToValueAtTime`, `cancelScheduledValues`): `play('wake-up', { duration: 1800 })` schedules its last hit before `currentTime + 1.8 + 1.2`, and its first hit after `currentTime`.
  - `stopWake()` ramps the bus gain to ~0 within 0.15 s. Calling it twice, or with no bus, doesn't throw.
  - Muted: `play('wake-up')` creates nothing.
  - A custom `wake-up` file also plays through the bus (so `stopWake` cuts it too).
- [ ] **Step 2: Run** `node --test tests/stella-sounds.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `out(send)` connects to `this.bus || this.master`.
  - `wakeUp(T)`: create a gain → master, set `this.wakeBus` and `this.bus`, schedule `SOUNDS.power` from `intro-sound.html` verbatim with `at = p => t0 + p*T`, then reset `this.bus = null`.
  - Map `'wake-up': () => this.wakeUp(...)` in `play`.
  - The echo send still goes to `space` (its tail is short; accepted).
- [ ] **Step 4: Run** the sound tests and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sounds): power-on sound for her wake-up`.

### Task 5: Overlay UI sounds

**Files:**
- Modify: `src/renderer/js/voice.js` (cues `menu-open`, `pick-chat`, `pick-voice`, `send`, `heard`), `src/renderer/js/talk-menu.js` (show + click), `src/renderer/js/chat.js:113` (`onSend`), `src/renderer/js/voice-call.js:246` (utterance accepted), `src/renderer/js/app.js:246-249` (wire `onHeard`)
- Test: `tests/stella-sounds.test.js`, `tests/talk-menu.test.js`, `tests/voice-call.test.js`

**Interfaces:**
- Consumes: `Voice.play(cue, { ambient: true })` (the existing ambient rule mutes it while she speaks).
- Produces: `VoiceCall` option `onHeard: () => void`, called once per accepted request, right where it switches to `'thinking'` after you stop talking (line 246). It is not called on the `speaking → thinking` path (line 295).

- [ ] **Step 1: Write the failing tests:**
  - Sounds: each of the 5 cues is in `CUES`. With the fake context, each cue's highest scheduled peak is ≤ 0.04 and below the `done` cue's peak.
  - Talk menu: `show()` plays `menu-open`. Clicking `[data-talk="chat"]` plays `pick-chat`, and `voice` plays `pick-voice`. A `show()` that is refused (gaming/fullscreen/putAway/dragging) plays nothing.
  - Voice call: a finished utterance calls `onHeard` once, and a `speaking → thinking` transition doesn't.
  - Chat: the panel's `onSend(text)` plays `send` once (with a stub voice). The programmatic `chat.send('/review today')` doesn't.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Recipes in `voice.js` are copied from `ui-sounds.html` `CUES` (`menuOpen`, `pickChat`, `pickVoice`, `send`, `heard`).
  - `TalkMenu` plays through `this.stella.voice?.play(…, { ambient: true })`.
  - In `chat.js`, `onSend` becomes `text => { this.voice.spoken?.stop(); this.voice.play('send', { ambient: true }); return this.send(text); }`.
  - `app.js` passes `onHeard: () => voice.play('heard', { ambient: true })` to `VoiceCall`. This also covers "Hey Stella" requests, which go through `voiceCall.start(event)`.
- [ ] **Step 4: Run** the tests and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sounds): low UI sounds for her menu, chat send and voice requests`.

### Task 6: Control room sounds

**Files:**
- Modify: `src/renderer/js/voice.js` (cues `room-open`, `toggle-on`, `toggle-off`), `src/settings-preload.js` (`onShown`, `listSounds`), `src/main/settings-window.js:10,49` (send `settings:shown`), `src/main/main.js:1379` (let the settings window call `sounds:list` too, if it checks the sender), `src/renderer/js/settings.js`
- Test: `tests/settings-ui.test.js` (or a new `tests/settings-sounds.test.js` using that file's harness), `tests/stella-sounds.test.js`

**Interfaces:**
- Produces:
  - `settingsHost.onShown(fn)`: main sends `'settings:shown'` each time the window is revealed or re-shown (both in `reveal()` and the `else` branch at line 49).
  - `settingsHost.listSounds() -> Promise<{name,url}[]>`
  - In `settings.js`: `const sounds = new Voice()`, configured from `state.config.muted/volume` on load and on every `onUpdate`.

- [ ] **Step 1: Write the failing tests:**
  - Sounds: the three cues are in `CUES`, and their peaks are ≤ 0.02 (lower than every overlay UI cue).
  - Settings: a user `change` on a `data-key` checkbox plays `toggle-on` when checked and `toggle-off` when unchecked. So does an `[data-action-switch]` (e.g. startup, gaming tile). A click on the `data-toggle` mute button plays `toggle-on` when muting and `toggle-off` when unmuting, before the patch applies.
  - Re-rendering from `onUpdate` (config changed elsewhere) plays nothing.
  - The `onShown` callback plays `room-open` once per show.
  - Muted config: nothing plays (the existing `play` rule, after `configure`).
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** with recipes from `ui-sounds.html` (`roomOpen`, `toggleOn`, `toggleOff`).
  - Play them with no `ambient`: the control room ignores her speech.
  - Load custom sounds through `listSounds()` and `sounds.loadCustom(list)`.
  - Check that the settings CSP (`connect-src 'self' stella:`) allows fetching `stella://usersounds/…`. It already lists `stella:`.
- [ ] **Step 4: Run** the tests and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sounds): quiet sounds for the control room`.

### Task 7: Docs, sound lab, final check

**Files:**
- Modify: `docs/SOUNDS.md` (table rows for the 9 cues), `tools/sound-lab.html` (buttons for them), `docs/STELLA.md` (intro section; "starts awake"), `README.md` + its FR twin ("What's next": the intro is no longer upcoming), any doc saying she starts resting if put away
- Test: `tests/stella-sounds.test.js`

- [ ] **Step 1: Write the failing test:** every cue in `CUES` appears as `` `cue` `` in `docs/SOUNDS.md`, and every cue appears in `tools/sound-lab.html`.
- [ ] **Step 2: Run** it. Expected: FAIL for the new cues.
- [ ] **Step 3: Update the docs and the sound lab.**
- [ ] **Step 4: Full verification.** Run `npm test`, `npm run test:stella`, `npm run test:desktop`. Expected: all green, except the known pre-existing failures listed in Global Constraints.
- [ ] **Step 5: Live run.** Launch with `npm run dev` and replay the intro with the `--dev` `intro` command. Watch for: ember beats, scan, ring drawing, blades with LEDs, settle with no jump; the sound in step. Check that a click mid-intro cuts it cleanly. Then launch from the desktop shortcut `Stella.lnk` to confirm the real start-up (memory rule: the shortcut must still launch the current version).
- [ ] **Step 6: Commit** `docs: wake-up intro and new UI sounds`.
