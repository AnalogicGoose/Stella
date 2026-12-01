// Stella: waking up. Every visible launch she powers on in about 1.8 s: a lone ember beats twice,
// her heart flickers on while a scan line lights the globe top to bottom, the ring draws itself
// around, the blades shoot out (a little past full length) with their LEDs blinking on one by one,
// the dots drift in, she flashes awake and her spin gets a push before it settles to normal.
// `wakeLook(p)` is that timeline (p = 0..1); buildScene (scene.js) reads it.
import { clamp } from './math.js';
import { clampToView, restDuration } from './wander.js';
import { isPoint } from './focus.js';

export const WAKE_MS = 1800;
export const WAKE_SPIN = 1.4;   // rad: the extra push her turn gets as she settles

const seg = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
const out = t => 1 - Math.pow(1 - t, 3);
const back = t => { const c1 = 1.8, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }; // ≈ +11 % overshoot
const beats = q => Math.exp(-Math.pow((q - 0.3) * 9, 2)) + 0.8 * Math.exp(-Math.pow((q - 0.75) * 9, 2));
const dip = (p, at) => Math.abs(p - at) <= 0.01;   // the heart's flicker: two short fixed dips
const DIM = 0.15;   // an LED not lit yet

// What the intro changes at progress p (0..1), or null once it is over.
export function wakeLook(p) {
  if (!(p < 1)) return null;
  p = Math.max(0, p);
  const e = seg(p, 0, 0.26);
  const ember = p < 0.32;
  let heart = p < 0.22 ? 0 : out(seg(p, 0.22, 0.4));
  if (dip(p, 0.26) || dip(p, 0.3)) heart *= 0.3;
  const g = seg(p, 0.62, 0.86), grow = g > 0 ? back(g) : 0;
  const on = seg(p, 0.64, 0.9) * 8, shown = clamp(grow * 3, 0, 1);
  // draw order: blade 0, stick 0, blade 1, stick 1, … (blade k lights at 2k, stick k at 2k + 1)
  const leds = Array.from({ length: 8 }, (_, i) => (on > i ? 1 : DIM) * shown);
  return {
    point: {
      alpha: ember ? 0.25 + 0.75 * beats(e) : 0.9 * (1 - seg(p, 0.32, 0.45)),
      size: ember ? 0.6 + 0.7 * beats(e) : 1.3,
    },
    heart,
    backing: out(seg(p, 0.15, 0.45)),   // her dark disc and unlit LEDs
    reveal: seg(p, 0.2, 0.5),
    arc: out(seg(p, 0.45, 0.66)),
    grow,
    leds,
    dots: seg(p, 0.78, 1),
    flash: Math.exp(-Math.pow((p - 0.86) * 16, 2)),
    spin: WAKE_SPIN * out(seg(p, 0.84, 1)),
  };
}

// ---- running it ----------------------------------------------------------------------------------
// Installed on Stella's prototype (getters included); `this` is the controller. Unseen at launch
// (a fullscreen app, a hidden window, no renderer) she just appears the usual way, silently. Reduced
// motion fades her in instead. A click on her, or putting her away, finishes it at once.

export const WAKE_FADE_MS = 400;   // reduced motion: a plain fade in

export const wakeState = () => ({ q: 1, running: false, reduced: false, waiters: [] });

export const Wake = {
  get waking() { return this.wakeup.running; },
  // The intro's look right now, for the scene (null when not waking, or under reduced motion).
  get wakeLookNow() { const w = this.wakeup; return w.running && !w.reduced ? wakeLook(w.q) : null; },
  get wakeOpacity() { const w = this.wakeup; return w.running && w.reduced ? clamp(w.q, 0, 1) : 1; },

  // Wakes up at `spot`. Resolves once she is fully awake (or the intro was cut short).
  wakeUp(spot) {
    if (this.stowed) return Promise.resolve();
    const unseen = this.hidden || this.fullscreen || this.gaming || (this.fullscreenProgress || 0) >= 1 || globalThis.document?.hidden
      || !this.renderer || this.renderer.lost;
    if (unseen) return this.materialize(spot);
    if (isPoint(spot)) { this.traveler.stop(false); this.pos = clampToView(spot, this.radius, this.view); }
    this.foldTo(0, { instant: true });
    const w = this.wakeup;
    settle(w.waiters);
    Object.assign(w, { q: 0, running: true, reduced: Boolean(this.reduced()) });
    this.voice?.play?.('wake-up', { duration: WAKE_MS });
    this.place();
    return new Promise(done => w.waiters.push(done));
  },

  // Once per frame, right after the fold.
  stepWake(dt) {
    const w = this.wakeup;
    if (!w.running) return;
    const spin = this.wakeLookNow?.spin ?? 0;
    w.q += dt * 1000 / (w.reduced ? WAKE_FADE_MS : WAKE_MS);
    if (w.q >= 1) this.endWake(spin);
  },

  // Cut short (a click, put away): straight to her normal look, the sound fades.
  finishWake() {
    if (!this.wakeup.running) return;
    this.voice?.stopWake?.();
    this.endWake(this.wakeLookNow?.spin ?? 0);
  },

  // Her turn keeps the push the intro gave it, so nothing jumps.
  endWake(spin) {
    const w = this.wakeup;
    w.running = false; w.q = 1;
    if (spin) { this.clock.blades += spin; this.clock.sticks += spin; this.clock.spin += 1.6 * spin; }
    this.nextMove = Math.max(this.nextMove ?? 0, this.now() + restDuration(this.random));
    settle(w.waiters);
  },
};

function settle(waiters) { for (const done of waiters.splice(0)) done(); }

// Before she wakes at launch: the fullscreen state is known (`known` settles) and the window is
// really shown (it can still report hidden right after it appears). Never waits longer than `timeout`.
export function wakeReady({ known, doc = globalThis.document, timeout = 500 }) {
  const limit = new Promise(done => setTimeout(done, timeout));
  const shown = () => new Promise(done => {
    if (!doc?.hidden) { done(); return; }
    const seen = () => { if (!doc.hidden) { doc.removeEventListener?.('visibilitychange', seen); done(); } };
    doc.addEventListener?.('visibilitychange', seen);
  });
  return Promise.race([limit, Promise.resolve(known).catch(() => {}).then(shown)]);
}
