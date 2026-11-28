// Stella: waking up. Every visible launch she powers on in about 1.8 s: a lone ember beats twice,
// her heart flickers on while a scan line lights the globe top to bottom, the ring draws itself
// around, the blades shoot out (a little past full length) with their LEDs blinking on one by one,
// the dots drift in, she flashes awake and her spin gets a push before it settles to normal.
// `wakeLook(p)` is that timeline (p = 0..1); buildScene (scene.js) reads it.
import { clamp } from './math.js';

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
    reveal: seg(p, 0.2, 0.5),
    arc: out(seg(p, 0.45, 0.66)),
    grow,
    leds,
    dots: seg(p, 0.78, 1),
    flash: Math.exp(-Math.pow((p - 0.86) * 16, 2)),
    spin: WAKE_SPIN * out(seg(p, 0.84, 1)),
  };
}
