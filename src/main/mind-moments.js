'use strict';
// Sessions and moments: pure logic, no I/O. Decides when the owner coming back,
// finishing an episode, starting something new or working on Stella is a moment
// worth being curious about. Questions are short English intents; a later step
// words them freely.

const MINUTE = 60_000;
const HOUR = 3_600_000;

const MOMENT_RETURN = Object.freeze({ type: 'return', value: 0.75 });
const MOMENT_LONG_RETURN = Object.freeze({ type: 'long-return', value: 0.7 });
const MOMENT_SURFACED = Object.freeze({ type: 'surfaced', value: 0.6 });
const MOMENT_NEW_SUBJECT = Object.freeze({ type: 'new-subject', value: 0.5 });
// 0.55 (pull 1.1) so it can surface on its own: the owner asked her to notice when he works on her.
const MOMENT_WORKING = Object.freeze({ type: 'working', value: 0.55 });

const MIN_AWAY_MS = 20 * MINUTE;
const LONG_AWAY_MS = 6 * HOUR;
const MIN_SURFACED_MS = 20 * MINUTE;
const NEW_SUBJECT_GAP_MS = HOUR;
const SURFACED_CATEGORIES = new Set(['video', 'gaming']);
// A new subject is a moment only for something he watches, plays or builds, and only once he has stayed on it.
const NEW_SUBJECT_CATEGORIES = new Set(['video', 'gaming', 'coding']);
const NEW_SUBJECT_MIN_MS = 10 * MINUTE;

class Sessions {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.open = null;
  }

  _close(end) {
    const s = this.open;
    this.open = null;
    return { subject: s.subject, category: s.category, start: s.start, end, durationMs: Math.max(0, end - s.start) };
  }

  // Returns the session it closed (subject changed or cleared), else null.
  activity({ subject, category } = {}) {
    const next = typeof subject === 'string' ? subject.trim() : '';
    if (this.open && next && this.open.subject === next) return null;
    const closed = this.open ? this._close(this.now()) : null;
    if (next) this.open = { subject: next, category, start: this.now() };
    return closed;
  }

  // Closes the open session at `at` (idle or lock start).
  pause(at) {
    return this.open ? this._close(at) : null;
  }

  current() {
    return this.open ? { subject: this.open.subject, category: this.open.category, start: this.open.start } : null;
  }
}

function localDate(at) {
  const d = new Date(at);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Most recent local 04:00 at or before `at`.
function dayStart(at) {
  const d = new Date(at);
  d.setHours(4, 0, 0, 0);
  if (d.getTime() > at) {
    const prev = new Date(at);
    prev.setDate(prev.getDate() - 1);
    prev.setHours(4, 0, 0, 0);
    return prev.getTime();
  }
  return d.getTime();
}

function pickMoment(input) {
  if (!input) return null;
  switch (input.kind) {
    case 'return': {
      const { awayMs, at, lastReturnAt } = input;
      if (!(awayMs >= MIN_AWAY_MS)) return null;
      const firstOfDay = lastReturnAt == null || lastReturnAt < dayStart(at);
      const def = awayMs >= LONG_AWAY_MS || firstOfDay ? MOMENT_LONG_RETURN : MOMENT_RETURN;
      return {
        ...def,
        // Per occurrence: every real absence gets fresh novelty; recentlySaid guards against repetition.
        key: `moment:${def.type}:${localDate(at)}:${at}`,
        question: def === MOMENT_LONG_RETURN ? 'How has he been, and what did he get up to?' : 'Where was he and how did it go?',
        facts: { awayMs, at },
      };
    }
    case 'surfaced': {
      const s = input.session;
      if (!s || !SURFACED_CATEGORIES.has(s.category) || !(s.durationMs >= MIN_SURFACED_MS)) return null;
      return {
        ...MOMENT_SURFACED,
        key: `moment:surfaced:${s.subject}`,
        question: `How was ${s.subject}?`,
        facts: { subject: s.subject, durationMs: s.durationMs, category: s.category, start: s.start, end: s.end },
      };
    }
    case 'subject': {
      const { subject, category, durationMs, known, lastNewSubjectAt, at } = input;
      if (!subject || known || !NEW_SUBJECT_CATEGORIES.has(category) || !(durationMs >= NEW_SUBJECT_MIN_MS)) return null;
      if (lastNewSubjectAt != null && at - lastNewSubjectAt < NEW_SUBJECT_GAP_MS) return null;
      return {
        ...MOMENT_NEW_SUBJECT,
        key: `moment:new-subject:${subject}`,
        question: `What is ${subject} and what does he like about it?`,
        facts: { subject },
      };
    }
    case 'working': {
      const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
      const project = typeof input.project === 'string' ? input.project.trim() : '';
      if (!subject) return null;
      const s = subject.toLowerCase();
      const match = project ? s === project.toLowerCase() : s === 'stella';
      if (!match) return null;
      return {
        ...MOMENT_WORKING,
        key: `moment:working:${subject}`,
        question: `What is he changing in ${subject}?`,
        facts: { subject },
      };
    }
    default:
      return null;
  }
}

function strongest(moments) {
  let best = null;
  for (const m of moments || []) if (m && (!best || m.value > best.value)) best = m;
  return best;
}

module.exports = {
  Sessions, pickMoment, strongest, NEW_SUBJECT_CATEGORIES, NEW_SUBJECT_MIN_MS,
  MOMENT_RETURN, MOMENT_LONG_RETURN, MOMENT_SURFACED, MOMENT_NEW_SUBJECT, MOMENT_WORKING,
};
