'use strict';
const { createHash } = require('node:crypto');
const { permissions } = require('./pc-context');
const { embed, relatedness } = require('./mind-embed');
const { classifyReaction, standaloneReaction, correctionRest } = require('./mind-reactions');
const { memoryIntent } = require('./memory-agent');
const { composeLine } = require('./mind-voice');
const { topBeliefs } = require('./mind-thinker');
const { isSensitiveTitle } = require('./mind-activity');
const { Sessions, pickMoment, strongest, NEW_SUBJECT_CATEGORIES, NEW_SUBJECT_MIN_MS } = require('./mind-moments');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const VOICE_WINDOW = 30_000;
const BUSY_PAUSE = 10;
const REPLY_WINDOW = 10 * MINUTE;
const EXPLAIN_WINDOW = 15 * MINUTE;
const RETURN_AWAY = 5 * MINUTE;
// Idle this long with a windowed video in front is an absence after all (fullscreen and Gaming mode stay uncapped).
const WINDOWED_VIDEO_AWAY = 90 * MINUTE;
const NEAR_DUPLICATE = 0.9;
const TITLE_LIMIT = 200;
const SUBJECT_LIMIT = 120;
// Closed sessions shorter than this are not recorded.
const MIN_SESSION = MINUTE;
// She never speaks about a video or game session while it is running.
const IMMERSIVE = new Set(['video', 'gaming']);
// A topic whose line was declined (silence or a near-repeat) is not composed again for this long.
const COMPOSE_BACKOFF = 30 * MINUTE;
const KNOWN_LIMIT = 20;
const ENGAGED = 0.3;
const COOLED = -0.15;
// Values for topics fed from existing sources rather than from a thought.
// A project at 0.55 can surface once on its own (pull 1.1); novelty then keeps it from repeating.
// Her own interests come last (pull 0.6, below the threshold alone).
const SOURCE_VALUE = { interest: 0.3, inquiry: 0.6, project: 0.55 };
// A thinker candidate this close to one of her interests (its label or its question) counts as her own interest.
const OWN_MATCH = 0.75;
// At most OWN_CAP of her last LINE_MEMORY spoken lines may be about her own interests.
const LINE_MEMORY = 5;
const OWN_CAP = 1;
// Both composers failing: retry after 3 min, doubling up to 30 min.
const FAIL_BACKOFF = 3 * MINUTE;
const FAIL_BACKOFF_MAX = 30 * MINUTE;
// Told beliefs passed to the composer for a follow-up.
const FOLLOW_UP_LIMIT = 2;
// What she knows, shared with her normal chat: its own byte cap and the top beliefs it lists.
const KNOWLEDGE_BYTES = 1500;
const KNOWLEDGE_BELIEFS = 15;
const ABSENCE_MOMENTS = new Set(['return', 'long-return']);
// An open moment gap (asked, then ignored) older than a day is stale: its moment has passed.
const MOMENT_GAP_TTL = DAY;
// Thinker candidate kinds mapped onto stored topic kinds.
const TOPIC_KIND = { question: 'question', share: 'share', want: 'want', offer: 'want', react: 'share' };
const EXPLAIN = /^why did you (?:bring (?:that|this|it) up|say (?:that|this)|speak up)[.!?\s]*$/i;
const ON_MIND = /^[¿¡]?\s*(?:what(?:'|’)?s on your mind|what are you thinking about|en qu[eé] (?:est[aá]s pensando|piensas)|qu[eé] tienes en (?:la )?mente)[?.!\s]*$/i;
const ABOUT_ME = /^[¿¡]?\s*(?:what do you know about me|qu[eé] sabes (?:de|sobre) m[ií])[?.!\s]*$/i;
const REASON = {
  question: 'I had a question on my mind about', share: 'I wanted to share something about',
  want: 'I wanted to do something with you about', project: 'I was thinking about your project:',
  interest: 'I was curious about', activity: 'I noticed', habit: 'I noticed a habit:',
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Weekday and local HH:MM, so the composer never sees raw epoch values.
const localTime = at => {
  const d = new Date(at);
  return `${WEEKDAYS[d.getDay()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const hash = text => createHash('sha256').update(text).digest('hex');
const normalized = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = text => String(text).trim().split(/\s+/).filter(Boolean).length;
const plain = text => String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// Beliefs about secrets, health or money are never stored (checked on accent-free lowercase text).
const SENSITIVE = new RegExp(String.raw`\b(?:passwords?|passcodes?|pins?|tokens?|address(?:es)?|medical|medicine|medication|health|` +
  String.raw`diagnos\w*|bank\w*|salary|debts?|credit cards?|contrasenas?|clave|salud|medic\w*|banco|bancari\w*|deudas?|sueldo|` +
  String.raw`direccion|doctors?|hospitals?|hospital(?:es)?|dentists?|dentistas?|therap(?:y|ies|ists?)|terapias?|terapeutas?|` +
  String.raw`pharmac(?:y|ies|ists?)|farmacias?|clinics?|clinicas?|psycholog\w*|psicolog\w*|psychiatr\w*|psiquiatr\w*)\b`);
// Natural-language memory commands belong to personal memory, never to the mind's thinker.
const SIMPLE_MEMORY = /^(?:(?:forget|olvida)(?: memory| recuerdo)?\s+#?\d+|edit memory\s+#?\d+\s*:|edita recuerdo\s+#?\d+\s*:|recall\s|recuerda sobre\s|remember\b|recuerda\b|olvida\b|forget\b)/i;
// A subject (a window title part or a gap's subject) about health, money or secrets never becomes a moment, gap or chat context.
const sensitiveSubject = text => typeof text === 'string' && text.trim() !== '' &&
  (SENSITIVE.test(plain(text)) || isSensitiveTitle(null, text));
const isMemoryCommand = text => SIMPLE_MEMORY.test(plain(text).trim()) || memoryIntent(text) === true;

// Stella's mind: events in, topics and beliefs learned, and she speaks when the urge is strong enough.
class Mind {
  constructor({ store, thinker, urge, settings, journal, interests, continuity = () => null,
    canRun = () => true, blockedReason = () => '', notify, canBringUp = () => true, codex, local,
    embedFn = embed, warmVoice = () => {}, project = () => '', isFullscreen = () => false, isGaming = () => false,
    now = Date.now }) {
    Object.assign(this, { store, thinker, urge, settings, journal, interests, continuity, canRun,
      blockedReason, notify, canBringUp, codex, local, embedFn, warmVoice, project, isFullscreen, isGaming, now });
    this.busy = false; this.closed = false; this.epoch = 0; this.done = Promise.resolve();
    // Bumped only by /mind reset: a thought begun before a reset is never absorbed after it.
    this.resets = 0;
    this.said = []; this.deferredUntil = 0; this.lastRaised = null; this.lastExplanation = null;
    this.lastCategory = null; this.lastSubject = null;
    // A never-seen subject he may stay on: it becomes a new-subject moment after NEW_SUBJECT_MIN_MS on it.
    this.pendingSubject = null;
    // Absence and the new-subject limit survive a restart: an absence in progress still ends in a return.
    this.awaySince = this.restore('awaySince'); this.away = this.awaySince != null;
    this.lastNewSubjectAt = this.restore('lastNewSubjectAt');
    // Whether each of her last spoken lines was about her own interests (persisted for the 1-in-5 cap).
    this.lastLines = this.restoreLines();
    // Topic id -> { until, ms }: both composers failed, so the pick is skipped until then (in memory only).
    this.failBackoff = new Map();
    // The answer the thinker has not turned into beliefs yet: its told beliefs are linked to it.
    this.answering = null;
    // Subject sessions (public: the app reads sessions.current()); moments wait here until the next run.
    this.sessions = new Sessions({ now }); this.moments = []; this.heldMoments = [];
    // Topic id -> time before which a declined topic is not added to the urge again (in memory only).
    this.composeBackoff = new Map(); this.composer = null;
    // Source key -> signature of the state already fed into the urge.
    this.fed = new Map();
    // Interest topic key -> its question (label and embedding), so paraphrases of the question also count as hers.
    this.ownContent = new Map();
    this.state = { lastInquiry: null };
  }

  enabled() {
    const cfg = this.settings();
    return !this.closed && cfg.autonomyEnabled !== false && cfg.proactiveEnabled !== false &&
      cfg.agentEnabled !== false && permissions(cfg.privacy).memoryEnabled && cfg.visible !== false;
  }
  status() {
    return { enabled: this.enabled(), busy: this.busy, urge: this.urge.current().length,
      lastThoughtAt: this.thinker.lastThoughtAt };
  }
  cancel() { this.epoch++; this.thinker.cancel(); this.composer?.abort(); }
  touch() { this.epoch++; this.state.lastInquiry = null; }
  defer(minutes = 60) {
    this.deferredUntil = Math.max(this.deferredUntil, this.now() + Math.max(0, Math.min(60, minutes)) * MINUTE);
  }
  close() {
    // Quitting (often a shutdown overnight) starts an absence unless one is already running; after the next
    // startup the first idle poll under 5 minutes ends it in a return.
    if (this.awaySince == null && this.enabled()) { this.awaySince = this.now(); this.persist('awaySince', this.awaySince); }
    this.closed = true; this.cancel();
  }

  restore(key) {
    try { const value = this.store.getState(key); return Number.isFinite(value) ? value : null; } catch { return null; }
  }
  restoreLines() {
    try {
      const value = this.store.getState('lastLines');
      return Array.isArray(value)
        ? value.filter(l => l && Number.isFinite(l.at) && typeof l.own === 'boolean').slice(-LINE_MEMORY) : [];
    } catch { return []; }
  }
  persist(key, value) {
    if (value != null && !this.enabled()) return;
    try { this.store.setState(key, value); } catch { /* the in-memory value still holds */ }
  }

  observe(kind, data = {}) {
    if (!this.enabled()) return false;
    let known = false;
    if (kind === 'activity') {
      // Full titles are stored (owner's decision, 2026-12-03); upstream drops them for private windows.
      const subject = typeof data.subject === 'string' && data.subject.trim() ? data.subject.trim().slice(0, SUBJECT_LIMIT) : null;
      data = { app: typeof data.app === 'string' ? data.app.slice(0, 80) : null, category: data.category ?? null, subject,
        ...(typeof data.title === 'string' ? { title: data.title.slice(0, TITLE_LIMIT) } : {}) };
      if (subject && subject !== this.lastSubject) known = this.seen(subject);
    }
    try { this.store.record(kind, data); } catch { return false; }
    if (kind === 'presence' && data.state === 'return' && data.awayMs >= RETURN_AWAY) {
      this.thinker.trigger('return', { awayMs: data.awayMs });
    } else if (kind === 'activity') {
      const subjectChanged = data.subject !== this.lastSubject;
      if (subjectChanged) this.subjectChanged(data, known);
      if ((data.category && data.category !== this.lastCategory) || (data.subject && subjectChanged)) {
        this.lastCategory = data.category;
        this.thinker.trigger('activity', { category: data.category, subject: data.subject });
      }
    } else if (kind === 'talk' && data.reaction) {
      this.thinker.trigger('reply', { topic: data.topic, reaction: data.reaction });
    } else if (kind === 'told') {
      this.thinker.trigger('told', { text: data.text });
    }
    return true;
  }

  // Any earlier activity event about this subject (old events without subjects never match).
  seen(subject) {
    try { return this.store.hasActivitySubject(subject); } catch { return true; }
  }

  // A subject change closes the running session and may be a moment: surfacing, something new, or working on her.
  subjectChanged({ subject, category }, known) {
    this.lastSubject = subject;
    const at = this.now();
    const closed = this.endSession(this.sessions.activity({ subject, category }));
    const moments = [pickMoment({ kind: 'surfaced', session: closed })];
    const allowed = subject && !sensitiveSubject(subject);
    this.pendingSubject = allowed && !known && NEW_SUBJECT_CATEGORIES.has(category) ? { subject, at } : null;
    if (allowed) moments.push(pickMoment({ kind: 'working', subject, project: this.project() }));
    this.addMoments(this.moments, moments);
  }

  // Moments about a sensitive subject are never kept.
  addMoments(list, moments) {
    list.push(...moments.filter(m => m && !sensitiveSubject(m.facts?.subject)));
  }

  // The pending new subject becomes a moment once he has stayed on it for NEW_SUBJECT_MIN_MS (at most once an hour).
  newSubject() {
    const pending = this.pendingSubject;
    if (!pending) return;
    const session = this.sessions.current();
    if (!session || session.subject !== pending.subject) { this.pendingSubject = null; return; }
    const at = this.now();
    if (at - session.start < NEW_SUBJECT_MIN_MS) return;
    this.pendingSubject = null;
    const fresh = pickMoment({ kind: 'subject', subject: session.subject, category: session.category,
      durationMs: at - session.start, known: false, lastNewSubjectAt: this.lastNewSubjectAt, at });
    if (!fresh) return;
    this.lastNewSubjectAt = at; this.persist('lastNewSubjectAt', at);
    this.addMoments(this.moments, [fresh]);
  }

  endSession(closed) {
    if (closed && closed.durationMs >= MIN_SESSION) {
      try { this.store.record('session', closed); } catch { /* the moment can still use it */ }
    }
    return closed;
  }

  // Away begins at the start of the idle period or at a lock/suspend; the running session ends there.
  wentAway(since) {
    this.away = true;
    if (this.awaySince == null) { this.awaySince = since; this.persist('awaySince', since); }
    const closed = this.endSession(this.sessions.pause(this.awaySince));
    this.lastSubject = null;
    // He is not at the desktop yet: surfacing from that session waits for the return.
    this.addMoments(this.heldMoments, [pickMoment({ kind: 'surfaced', session: closed })]);
  }

  // No input while watching a video, playing, in fullscreen or in Gaming mode is not an absence; for a windowed
  // video only up to WINDOWED_VIDEO_AWAY of idle.
  immersed(idleMs = 0) {
    if (this.isFullscreen() === true || this.isGaming() === true) return true;
    const category = this.sessions.current()?.category;
    if (category === 'video') return idleMs < WINDOWED_VIDEO_AWAY;
    return IMMERSIVE.has(category);
  }

  // null means no data (locked, suspended, or presence not allowed): away state is left as it is.
  observeIdle(seconds) {
    if (!Number.isFinite(seconds)) return;
    const wasAway = this.away;
    if (seconds >= 300 && !wasAway && !this.immersed(seconds * 1000)) {
      this.wentAway(this.now() - seconds * 1000);
      this.observe('presence', { state: 'away', awayMs: seconds * 1000 });
    } else if (wasAway && seconds < 300) this.returned();
  }

  // Windows session events: locking or suspending starts an absence; unlocking or resuming after one is a return.
  observeSession(event) {
    if (event === 'lock-screen' || event === 'suspend') this.wentAway(this.now());
    else if ((event === 'unlock-screen' || event === 'resume') && this.awaySince != null) this.returned();
  }

  returned() {
    const at = this.now();
    const from = this.awaySince ?? at;
    const awayMs = at - from;
    this.away = false; this.awaySince = null; this.persist('awaySince', null);
    this.observe('presence', { state: 'return', awayMs });
    const held = this.heldMoments; this.heldMoments = [];
    if (!this.enabled()) return;
    let lastReturnAt = null;
    try { lastReturnAt = this.store.getState('lastReturnAt'); } catch { /* treated as the first return */ }
    const moment = pickMoment({ kind: 'return', awayMs, at, lastReturnAt });
    // The away period, for the told event if he answers.
    if (moment) moment.facts = { ...moment.facts, from, to: at };
    this.addMoments(this.moments, [...held, moment]);
    this.persist('lastReturnAt', at);
  }

  // Moments fired since the last run: only the strongest becomes a candidate (with its knowledge gap).
  async admitMoments() {
    const moment = strongest(this.moments);
    this.moments = [];
    if (!moment) return;
    // A dismissed moment gets no new gap either.
    if (!this.canBringUp(moment.question) ||
      this.store.topics({ includeSuppressed: true }).some(t => t.suppressed && t.key === moment.key)) return;
    const subject = moment.facts?.subject ?? null;
    // Each occurrence gets its own gap, created only when its line is spoken: a moment that fires again is a new
    // question, not the old answered one.
    const occurrence = `${moment.key}@${this.now()}`;
    const known = this.followUps(moment);
    await this.admit({ key: moment.key, kind: 'question', urgeKind: 'question', label: moment.question,
      content: JSON.stringify(this.composerFacts(moment)), value: moment.value, source: 'moment',
      data: { moment, subject, occurrence, known } });
  }

  // What the composer gets about a moment: its facts without raw epoch values, plus local time and minutes.
  composerFacts(moment) {
    const { at, from, to, start, end, ...facts } = moment.facts || {};
    const when = [to, end, at].find(Number.isFinite) ?? this.now();
    return { ...facts, localTime: localTime(when),
      ...(Number.isFinite(facts.awayMs) ? { minutesAway: Math.round(facts.awayMs / MINUTE) } : {}),
      ...(Number.isFinite(facts.durationMs) ? { minutes: Math.round(facts.durationMs / MINUTE) } : {}) };
  }

  // Told beliefs a moment can build on: the same subject, or for a return the same local hour (±1) on the same weekday.
  followUps(moment) {
    let told;
    try { told = this.store.beliefs().filter(b => b.source === 'told'); } catch { return []; }
    const subject = typeof moment.facts?.subject === 'string' ? moment.facts.subject.toLowerCase() : '';
    const to = ABSENCE_MOMENTS.has(moment.type) && Number.isFinite(moment.facts?.to) ? new Date(moment.facts.to) : null;
    const matches = b => {
      if (subject && (String(b.data?.subject ?? '').toLowerCase() === subject || b.text.toLowerCase().includes(subject))) return true;
      if (!to || b.data?.about !== 'absence' || !Number.isFinite(b.data?.at)) return false;
      const then = new Date(b.data.at);
      return then.getDay() === to.getDay() && Math.abs(then.getHours() - to.getHours()) <= 1;
    };
    return topBeliefs(told.filter(matches), FOLLOW_UP_LIMIT).map(b => ({ id: b.id, text: b.text }));
  }

  // True when the candidate is about the video or game session that is still running.
  aboutRunningSession(candidate) {
    const session = this.sessions.current();
    if (!session || !IMMERSIVE.has(session.category)) return false;
    const same = value => typeof value === 'string' && value.trim().toLowerCase() === session.subject.toLowerCase();
    return same(this.topicById(candidate.topicId)?.label) || same(candidate.data?.subject) ||
      same(candidate.data?.moment?.facts?.subject);
  }

  isOwn(candidate) { return candidate.source === 'interest' || candidate.data?.own === true; }
  ownCapped() { return this.lastLines.slice(-LINE_MEMORY).filter(l => l.own).length >= OWN_CAP; }

  // The strongest ready candidate that is not about a running video or game, not backed off after a failed
  // compose, and not her own interest while the 1-in-5 cap is reached; skipped ones stay in the urge.
  pickReady() {
    const capped = this.ownCapped();
    const at = this.now();
    const skip = c => this.aboutRunningSession(c) || (this.failBackoff.get(c.topicId)?.until ?? 0) > at ||
      (capped && this.isOwn(c));
    const first = this.urge.ready();
    if (!first || !skip(first)) return first;
    return this.urge.current().filter(c => c.pull >= this.urge.threshold && !skip(c))
      .sort((a, b) => b.pull - a.pull)[0] || null;
  }

  hear(text) {
    if (!this.enabled() || typeof text !== 'string' || !text.trim() || isMemoryCommand(text)) return;
    // Only the word count is stored; the text itself goes to the local thinker.
    try { this.store.record('talk', { from: 'owner', words: words(text) }); } catch { return; }
    this.thinker.trigger('heard', { heard: text });
  }

  // Lower for recently raised topics: linear recovery over a day, floor 0.1.
  novelty(topic) {
    if (topic.lastRaised == null) return 1;
    return Math.min(1, Math.max(0.1, (this.now() - topic.lastRaised) / DAY));
  }

  async admit({ key, kind, urgeKind, label, content, value, source, data }) {
    if (!this.canBringUp(label) || !this.canBringUp(content)) return null;
    const resets = this.resets;
    const embedding = await this.embedFn(label);
    if (resets !== this.resets) return null;
    const candidate = { label, embedding };
    const all = this.store.topics({ includeSuppressed: true });
    const blocked = all.filter(t => t.suppressed).some(t => t.key === key || relatedness(candidate, t) >= NEAR_DUPLICATE);
    if (blocked) return null;
    if (source === 'interest' && content && content !== label) {
      const question = { label: content, embedding: await this.embedFn(content) };
      if (resets !== this.resets) return null;
      this.ownContent.set(key, question);
    }
    // A thought about one of her own interests ranks like the interest itself.
    if (source === 'thinker' && all.some(t => !t.suppressed && t.kind === 'interest' && t.key.startsWith('interest:') &&
      Math.max(relatedness(candidate, t), this.ownContent.has(t.key) ? relatedness(candidate, this.ownContent.get(t.key)) : 0) >= OWN_MATCH)) {
      value = SOURCE_VALUE.interest; data = { ...data, own: true };
    }
    const topic = this.store.topic({ key, kind, label, embedding });
    if (topic.suppressed) return null;
    if ((this.composeBackoff.get(topic.id) ?? 0) > this.now()) return topic;
    this.urge.add({ topicId: topic.id, kind: urgeKind, content, value, weight: topic.weight,
      novelty: this.novelty(topic), source, data });
    return topic;
  }

  // Feed one source state at most once; a changed signature feeds it again.
  async feed(key, signature, entry) {
    if (this.fed.get(key) === signature) return;
    this.fed.set(key, signature);
    await this.admit({ key, ...entry });
  }

  async feedSources() {
    for (const row of this.interests?.candidates() || []) {
      if (!row?.focus) continue;
      await this.feed(`interest:${row.id}`, JSON.stringify([row.focus, row.question, row.status]), {
        kind: 'interest', urgeKind: 'share', label: row.focus, content: row.question || row.focus,
        value: SOURCE_VALUE.interest, source: 'interest', data: { interestId: row.id } });
    }
    if (this.journal?.allowed()) {
      const rows = this.journal.conversationCandidates ? this.journal.conversationCandidates() : this.journal.list(20);
      for (const row of rows) {
        // Grounded inquiries are fed whatever their next step; the urge and composer decide whether to ask.
        if (row.status !== 'open') continue;
        await this.feed(`inquiry:${row.id}`, JSON.stringify([row.question, row.evidence_revision || 0]), {
          kind: 'question', urgeKind: 'question', label: row.subject || row.question, content: row.question,
          value: SOURCE_VALUE.inquiry, source: 'inquiry',
          data: { inquiryId: row.id, subject: row.subject, revision: row.evidence_revision } });
      }
    }
    const saved = this.continuity();
    const goal = (Array.isArray(saved) ? saved : saved ? [saved] : [])
      .find(row => row?.type === 'goal' && row.status === 'active' && row.text && row.next_step);
    if (goal) {
      await this.feed(`project:${goal.id ?? goal.text}`, JSON.stringify([goal.text, goal.next_step]), {
        kind: 'project', urgeKind: 'project', label: goal.text, content: `${goal.text}. Next step: ${goal.next_step}`,
        value: SOURCE_VALUE.project, source: 'project', data: { goalId: goal.id } });
    }
  }

  async absorb(thought, answering = null) {
    const resets = this.resets;
    for (const c of thought.candidates) {
      if (resets !== this.resets) return;
      const kind = TOPIC_KIND[c.kind] || 'share';
      await this.admit({ key: `${kind}:${normalized(c.topic)}`, kind, urgeKind: c.kind, label: c.topic,
        content: c.content, value: c.value, source: 'thinker' });
    }
    for (const g of thought.gaps || []) {
      if (resets !== this.resets) return;
      if (sensitiveSubject(g.question) || sensitiveSubject(g.subject)) continue;
      let gap;
      try { gap = this.store.gap({ question: g.question, subject: g.subject, value: g.value, source: 'thinker' }); } catch { continue; }
      // Asked, answered and dropped gaps are not offered again from a thought.
      if (gap?.status !== 'open') continue;
      await this.admit({ key: `gap:${gap.id}`, kind: 'question', urgeKind: 'question', label: gap.question,
        content: gap.question, value: gap.value, source: 'gap', data: { gapId: gap.id, subject: gap.subject } });
    }
    for (const b of thought.beliefs) {
      if (resets !== this.resets) return;
      if (SENSITIVE.test(plain(b.text))) continue;
      // A belief that only rewords a live one is skipped; the exact same text updates it.
      if (this.store.beliefs().some(x => x.text !== b.text && relatedness({ label: x.text }, { label: b.text }) >= NEAR_DUPLICATE)) continue;
      // Told beliefs from an answer are linked to what was asked, so later moments can build on them.
      const link = answering && b.source === 'told' ? { about: answering.about, subject: answering.subject, at: answering.at } : null;
      const prior = this.store.beliefs().find(x => x.text === b.text)?.data ?? null;
      // The answer itself is the told event (see answered); told beliefs record no events of their own.
      this.store.belief({ text: b.text, data: link ?? prior, confidence: b.confidence, source: b.source });
    }
  }

  topicById(id) { return this.store.topics({ includeSuppressed: true }).find(t => t.id === id) || null; }
  gapById(id) {
    try { return this.store.getGap(id); } catch { return null; }
  }
  // Moves a gap only from one of the expected statuses (setGap itself has no transition guard).
  moveGap(id, status, from = ['asked']) {
    if (id == null) return;
    const gap = this.gapById(id);
    try { if (gap && from.includes(gap.status)) this.store.setGap(id, status); } catch { /* the reaction still holds */ }
  }

  // A moment gap back to open (asked, then ignored) is never asked again once its moment has passed: dropped after a day.
  dropStaleMomentGaps() {
    try {
      const cutoff = this.now() - MOMENT_GAP_TTL;
      for (const g of this.store.gaps({ status: 'open' })) {
        if (g.source === 'moment' && g.createdAt < cutoff) this.store.setGap(g.id, 'dropped');
      }
    } catch { /* retried on the next run */ }
  }

  // A raised topic nobody answered within the reply window (or before her next line) counts as ignored.
  // Its gap goes back to open once; asked twice and ignored again, it is dropped.
  settleIgnored(force = false) {
    const last = this.lastRaised;
    if (!last || (!force && this.now() - last.at < REPLY_WINDOW)) return;
    this.lastRaised = null;
    this.store.adjust(last.topicId, COOLED);
    this.store.record('talk', { from: 'owner', topicId: last.topicId, reaction: 'ignored', latencyMs: null });
    if (last.gapId != null) this.moveGap(last.gapId, (this.gapById(last.gapId)?.askedCount ?? 0) >= 2 ? 'dropped' : 'open');
  }

  awaitingAnswer() {
    const last = this.lastRaised;
    return Boolean(last && (last.gapId != null || last.moment) && this.now() - last.at < REPLY_WINDOW);
  }

  async run() {
    if (!this.enabled() || this.busy) return false;
    this.busy = true;
    const epoch = this.epoch, resets = this.resets;
    let finish; this.done = new Promise(resolve => { finish = resolve; });
    try {
      this.settleIgnored();
      this.dropStaleMomentGaps();
      // Only an answer given before this thought started can be in it.
      const answering = this.answering;
      const thought = await this.thinker.step();
      if (!this.enabled() || resets !== this.resets) return false;
      if (thought) {
        await this.absorb(thought, answering);
        if (answering && this.answering === answering) this.answering = null;
      }
      await this.feedSources();
      this.newSubject();
      await this.admitMoments();
      if (this.now() < this.deferredUntil) return false;
      // While her question (a gap or a moment) can still be answered, she says nothing new: the window ends
      // when he replies (respond clears lastRaised) or when it expires (settleIgnored).
      if (this.awaitingAnswer()) return false;
      const pick = this.pickReady();
      if (!pick || !this.canRun()) return false;
      const topic = this.topicById(pick.topicId);
      if (!topic || topic.suppressed) { this.urge.drop(pick.topicId); return false; }
      const cfg = this.settings();
      const voice = cfg.proactiveVoice === true && cfg.ttsEnabled === true && !cfg.muted;
      if (voice) this.warmVoice();
      const composer = this.composer = new AbortController();
      // Follow-up facts still believed (one may have been forgotten since the moment was admitted).
      const live = new Set(this.store.beliefs().map(b => b.id));
      const known = (pick.data?.known || []).filter(k => live.has(k.id));
      const line = await composeLine({ candidate: { kind: pick.kind, topic: topic.label, content: pick.content, known: known.map(k => k.text) },
        recentlySaid: this.said, language: cfg.lang || 'en', codex: this.codex, local: this.local, signal: composer.signal });
      if (this.composer === composer) this.composer = null;
      if (epoch !== this.epoch) return false;
      // Both models failed: the candidate stays, but is skipped for 3 min, doubling up to 30 min.
      if (!line) {
        const prev = this.failBackoff.get(pick.topicId);
        const ms = prev ? Math.min(prev.ms * 2, FAIL_BACKOFF_MAX) : FAIL_BACKOFF;
        this.failBackoff.set(pick.topicId, { until: this.now() + ms, ms });
        return false;
      }
      this.failBackoff.delete(pick.topicId);
      // A declined line leaves the urge and is not composed again for a while.
      if (line.declined) {
        this.urge.drop(pick.topicId); this.composeBackoff.set(pick.topicId, this.now() + COMPOSE_BACKOFF); return false;
      }
      if (!this.enabled() || !this.canRun()) return false;
      const inquiry = pick.source === 'inquiry' ? pick.data : null;
      if (inquiry && this.journal.reserveQuestion && !this.journal.reserveQuestion(inquiry.inquiryId, inquiry.revision)) {
        this.urge.drop(pick.topicId); return false;
      }
      const at = this.now();
      const replyTo = hash(`${topic.key}:${at}`);
      const voiceUntil = voice ? at + VOICE_WINDOW : 0;
      if (await this.notify(line.text, { voiceUntil, replyTo }) === false) return false;
      this.settleIgnored(true);
      this.urge.spoke(topic.id);
      this.store.raised(topic.id);
      this.store.record('talk', { from: 'stella', topicId: topic.id, by: line.by });
      // One gap per line: asking marks it asked, and the reply decides what happens to it next.
      // A moment's gap is created now that its line is spoken.
      const moment = pick.data?.moment;
      let pickGapId = pick.data?.gapId ?? null;
      if (moment && pickGapId == null) {
        try {
          const created = this.store.gap({ question: moment.question, subject: pick.data.subject ?? null, value: moment.value,
            source: 'moment', key: pick.data.occurrence ?? `${moment.key}@${at}` });
          pickGapId = created?.id ?? null;
        } catch { /* the line still stands */ }
      }
      const gap = pickGapId != null ? this.gapById(pickGapId) : null;
      let gapId = null;
      if (gap?.status === 'open') { try { this.store.setGap(gap.id, 'asked'); gapId = gap.id; } catch { /* asked anyway */ } }
      const about = !moment ? 'other' : ABSENCE_MOMENTS.has(moment.type) ? 'absence' : moment.type === 'surfaced' ? 'session' : 'other';
      const facts = moment?.facts ?? {};
      this.lastRaised = { topicId: topic.id, replyTo, at, gapId, moment: Boolean(moment), question: gap?.question ?? null,
        subject: pick.data?.subject ?? facts.subject ?? null, beliefIds: known.map(k => k.id), about,
        from: about === 'absence' ? facts.from ?? null : null, to: about === 'absence' ? facts.to ?? null : null,
        ...(about === 'session' ? { start: facts.start ?? null, end: facts.end ?? null, category: facts.category ?? null } : {}) };
      this.lastLines = [...this.lastLines, { at, own: this.isOwn(pick) }].slice(-LINE_MEMORY);
      this.persist('lastLines', this.lastLines);
      this.lastExplanation = { at, replyTo, reason: `${REASON[pick.kind] || REASON[topic.kind] || 'I was thinking about'} ${topic.label}.` };
      this.state.lastInquiry = inquiry ? { id: inquiry.inquiryId, subject: inquiry.subject, revision: inquiry.revision, at } : null;
      if (pick.source === 'interest') this.interests?.discussed?.(pick.data.interestId);
      this.said = [...this.said, line.text].slice(-12);
      return true;
    } catch {
      return false;
    } finally { this.busy = false; this.composer = null; finish(); }
  }

  // With her line's replyTo the reply is fully classified. Without it, inside the reply window, only a short
  // standalone dismissal or "later" phrase counts; anything else is ordinary conversation and is not a reaction.
  async respond(text, replyTo) {
    const last = this.lastRaised;
    if (!last || !this.enabled() || typeof text !== 'string' || /^\s*\//.test(text)) return null;
    const latencyMs = this.now() - last.at;
    const matches = typeof replyTo === 'string' && replyTo === last.replyTo;
    if (!matches && latencyMs >= REPLY_WINDOW) { this.settleIgnored(); return null; }
    if (!matches && !standaloneReaction(text)) return null;
    this.lastRaised = null;
    const topic = this.topicById(last.topicId);
    if (!topic) return null;
    const reaction = matches ? await classifyReaction({ text, latencyMs, embedFn: this.embedFn }) : standaloneReaction(text);
    if (!reaction) return null;
    // "eso no es cierto, fui a clase": a correction, then the real answer. The beliefs her line used are forgotten
    // and the rest answers her question like an engaged reply.
    const rest = matches && ['engaged', 'short', 'correction'].includes(reaction) ? correctionRest(text) : null;
    if (rest) {
      this.observe('talk', { from: 'owner', topicId: topic.id, topic: topic.label, reaction: 'correction', latencyMs, words: words(text) });
      this.forgetUsed(last);
      this.store.adjust(topic.id, ENGAGED);
      if (last.gapId != null) this.answered(last, rest, { correction: text });
      else this.thinker.trigger('answer', { correction: text, question: last.question, subject: last.subject });
      return null;
    }
    this.observe('talk', { from: 'owner', topicId: topic.id, topic: topic.label, reaction, latencyMs, words: words(text) });
    const es = this.settings().lang === 'es';
    if (reaction === 'engaged' || reaction === 'short') {
      this.store.adjust(topic.id, reaction === 'engaged' ? ENGAGED : COOLED);
      if (last.gapId != null) this.answered(last, text);
    } else if (reaction === 'correction') {
      // Her line built on beliefs he says are wrong: forget them (tombstoned) and let the thinker learn what is right.
      this.forgetUsed(last);
      this.moveGap(last.gapId, 'open');
      this.thinker.trigger('answer', { correction: text, question: last.question, subject: last.subject });
      return { handled: true, pursuitFeedback: true, text: es ? 'Entendido, me equivoqué.' : 'Got it, I had that wrong.' };
    } else if (reaction === 'later') {
      // "Later" carries no penalty: the ask it answered is undone.
      if (last.gapId != null) { try { this.store.unask(last.gapId); } catch { /* the deferral still holds */ } }
      this.urge.drop(topic.id); this.defer(BUSY_PAUSE);
      return { handled: true, pursuitFeedback: true, endVoice: true,
        text: es ? 'Claro. Lo dejamos para más tarde.' : 'Of course. Later, then.' };
    } else if (reaction === 'dismissed') {
      this.dismiss(topic);
      this.moveGap(last.gapId, 'dropped', ['open', 'asked']);
      return { handled: true, pursuitFeedback: true, endVoice: true,
        text: es ? 'Entendido. No vuelvo a sacar ese tema.' : 'Got it. I won’t bring that up again.' };
    }
    return null;
  }

  // His reply to her gap question: the gap is answered, the thinker gets the answer, and one structured told event
  // is recorded (the away period for an absence, the session for a surfaced one) as training data for later rhythm learning.
  answered(last, text, extra = {}) {
    this.moveGap(last.gapId, 'answered');
    this.thinker.trigger('answer', { question: last.question, answer: text, subject: last.subject, ...extra });
    const at = this.now();
    this.answering = { about: last.about, subject: last.subject, at: last.about === 'absence' ? (last.to ?? at) : at };
    // Like beliefs, an answer about secrets, health or money is never stored.
    if (SENSITIVE.test(plain(text))) return;
    try {
      this.store.record('told', { text, about: last.about, subject: last.subject, from: last.from ?? null, to: last.to ?? null,
        ...(last.about === 'session' ? { start: last.start, end: last.end, category: last.category } : {}) });
    } catch { /* the thinker still has the answer */ }
  }

  // The beliefs her line built on, which he said are wrong (tombstoned, never relearned from the same text).
  forgetUsed(last) {
    for (const id of last.beliefIds || []) { try { this.store.forgetBelief(id); } catch { /* keep going */ } }
  }

  // Suppress the topic and its near-duplicates; each suppressed topic also dismisses the interest or question it came from.
  dismiss(topic) {
    this.store.suppress(topic.id, null);
    this.urge.drop(topic.id);
    const caught = [topic];
    for (const other of this.store.topics()) {
      if (relatedness(topic, other) < NEAR_DUPLICATE) continue;
      this.store.suppress(other.id, topic.id);
      this.urge.drop(other.id);
      caught.push(other);
    }
    for (const t of caught) {
      const [source, id] = t.key.split(':');
      try {
        if (source === 'interest' && t.kind === 'interest') this.interests?.route(`/interests dismiss ${id}`, () => {});
        if (source === 'inquiry') this.journal?.update(Number(id), 'dismissed');
      } catch { /* the mind suppression already holds */ }
    }
  }

  explain(text, replyTo) {
    if (typeof text !== 'string' || !EXPLAIN.test(text.trim())) return null;
    const last = this.lastExplanation;
    if (!last || this.now() - last.at >= EXPLAIN_WINDOW || (replyTo && replyTo !== last.replyTo)) return null;
    return { handled: true, pursuitFeedback: true, text: last.reason };
  }

  summary(es) {
    // Moment topics are one-off questions, not what is on her mind.
    const topics = this.store.topics().filter(t => !t.key.startsWith('moment:')).sort((a, b) => b.weight - a.weight).slice(0, 5);
    return topics.length
      ? topics.map(t => `#${t.id} ${t.label} (${t.kind}, ${t.weight.toFixed(2)})`).join('\n')
      : es ? 'Nada en particular por ahora.' : 'Nothing in particular right now.';
  }
  known(es) {
    const all = this.store.beliefs();
    if (!all.length) return es ? 'Todavía no sé mucho de ti.' : 'I don’t know much about you yet.';
    const total = all.length;
    const lines = topBeliefs(all, KNOWN_LIMIT).map(b => `#${b.id} ${b.text}`);
    if (total > KNOWN_LIMIT) lines.push(es ? `…y ${total - KNOWN_LIMIT} más.` : `…and ${total - KNOWN_LIMIT} more.`);
    return lines.join('\n');
  }

  // What she knows, for her normal chat context: the current session, top beliefs, open thinker gaps and
  // suppressed labels. Capped at maxBytes on its own (not part of promptBudget): beliefs are trimmed first, then gaps.
  knowledge({ maxBytes = KNOWLEDGE_BYTES } = {}) {
    if (!this.enabled() || !permissions(this.settings().privacy).memoryRecall) return null;
    let beliefs, questions, labels;
    try {
      beliefs = topBeliefs(this.store.beliefs(), KNOWLEDGE_BELIEFS)
        .map(b => ({ text: b.text, how: b.source === 'told' ? 'told' : 'inferred' }));
      // Moment gaps travel with their moment's candidate and are never shared with chat.
      questions = this.store.gaps({ status: 'open' }).filter(g => g.source === 'thinker').map(g => g.question);
      labels = this.store.topics({ includeSuppressed: true }).filter(t => t.suppressed).map(t => t.label);
    } catch { return null; }
    const session = this.sessions.current();
    const now = session ? { subject: sensitiveSubject(session.subject) ? null : session.subject, category: session.category,
      sinceMin: Math.max(0, Math.round((this.now() - session.start) / MINUTE)) } : null;
    if (!now && !beliefs.length && !questions.length && !labels.length) return null;
    const result = { now, beliefs,
      gaps: { note: 'ask at most one, and only if it fits the conversation', questions },
      avoid: { note: 'never bring these up', labels } };
    const over = () => Buffer.byteLength(JSON.stringify(result)) > maxBytes;
    while (over() && beliefs.length) beliefs.pop();
    while (over() && questions.length) questions.pop();
    // Last resort, so the cap always holds: the oldest suppressed labels go.
    while (over() && labels.length) labels.shift();
    return over() ? null : result;
  }

  route(text) {
    if (typeof text !== 'string') return null;
    const input = text.trim();
    const es = this.settings().lang === 'es';
    if (ON_MIND.test(input)) return { handled: true, text: this.summary(es) };
    if (ABOUT_ME.test(input)) return { handled: true, text: this.known(es) };
    const match = /^\/mind(?:\s+(.*))?$/i.exec(input);
    if (!match) return null;
    const arg = (match[1] || '').trim();
    if (!arg) return { handled: true, text: `Topics:\n${this.summary(false)}\n\nBeliefs:\n${this.known(false)}` };
    if (/^suppressed$/i.test(arg)) {
      const rows = this.store.topics({ includeSuppressed: true }).filter(t => t.suppressed);
      return { handled: true, text: rows.length
        ? rows.map(t => `#${t.id} ${t.label}${t.origin == null ? '' : ` (with #${t.origin})`}`).join('\n')
        : 'No suppressed topics.' };
    }
    const restore = /^restore\s+#?(\d+)$/i.exec(arg);
    if (restore) {
      const id = Number(restore[1]);
      const keys = this.store.topics({ includeSuppressed: true })
        .filter(t => t.suppressed && (t.id === id || t.origin === id)).map(t => t.key);
      if (!this.store.restore(id)) return { handled: true, text: `Topic #${id} is not suppressed.` };
      for (const key of keys) this.fed.delete(key);
      return { handled: true, text: `Topic #${id} restored in Stella's mind. An interest or question dismissed with it stays dismissed.` };
    }
    const forget = /^forget\s+#?(\d+)$/i.exec(arg);
    if (forget) {
      const id = Number(forget[1]);
      return { handled: true, text: this.store.forgetBelief(id) ? `Forgot belief #${id}.` : `Belief #${id} not found.` };
    }
    if (/^reset$/i.test(arg)) {
      // Full reset: abort the in-flight thought and line (cancel bumps the epoch) and drop queued triggers,
      // which may carry text heard before the reset.
      this.resets++; this.cancel(); this.thinker.clear();
      this.store.clear(); this.urge.clear(); this.fed.clear(); this.composeBackoff.clear(); this.ownContent.clear();
      this.lastRaised = null; this.lastExplanation = null; this.state.lastInquiry = null;
      this.moments = []; this.heldMoments = []; this.lastNewSubjectAt = null; this.pendingSubject = null;
      // Absence, sessions and line history live in memory too; the store copies were cleared above.
      this.away = false; this.awaySince = null; this.lastSubject = null; this.lastCategory = null;
      this.sessions = new Sessions({ now: this.now });
      this.lastLines = []; this.failBackoff.clear(); this.answering = null;
      return { handled: true, text: 'Mind cleared.' };
    }
    return { handled: true, text: 'Use /mind, /mind suppressed, /mind restore <id>, /mind forget <belief id>, or /mind reset.' };
  }
}

module.exports = { Mind, BUSY_PAUSE, isMemoryCommand };
