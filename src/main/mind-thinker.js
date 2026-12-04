'use strict';
const { CHARACTER_VOICE } = require('./personality');

const KINDS = ['question', 'offer', 'share', 'want', 'react'];
const SOURCES = ['told', 'inferred'];
const THOUGHT_SCHEMA = { type: 'object', additionalProperties: false, required: ['candidates', 'beliefs'], properties: {
  candidates: { type: 'array', maxItems: 3, items: { type: 'object', additionalProperties: false,
    required: ['kind', 'topic', 'content', 'value'], properties: {
      kind: { type: 'string', enum: KINDS }, topic: { type: 'string', maxLength: 80 },
      content: { type: 'string', maxLength: 280 }, value: { type: 'number', minimum: 0, maximum: 1 } } } },
  beliefs: { type: 'array', maxItems: 3, items: { type: 'object', additionalProperties: false,
    required: ['text', 'confidence', 'source'], properties: {
      text: { type: 'string', maxLength: 160 }, confidence: { type: 'number', minimum: 0, maximum: 1 },
      source: { type: 'string', enum: SOURCES } } } },
} };
const SYSTEM = `${CHARACTER_VOICE}

You are thinking privately; nothing you write is said aloud. Notice what is new about the owner, what you do not understand yet, and what you would genuinely like to say, ask, offer or do with him. Prefer him and shared things over abstract topics. Suppressed topics are off-limits. Never record passwords, PINs, tokens, health, medical, financial or bank details as beliefs.`;
const EVENT_LIMIT = 50;
const TOPIC_LIMIT = 20;
const BELIEF_LIMIT = 40;
// Strongest first: by confidence, then most recently updated.
const topBeliefs = (beliefs, limit) => [...beliefs]
  .sort((a, b) => b.confidence - a.confidence || b.updatedAt - a.updatedAt || b.id - a.id).slice(0, limit);

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const text = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max &&
  !/[\x00-\x1f\x7f]/.test(value);
const unit = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function validate(value) {
  if (!exact(value, ['candidates', 'beliefs']) || !Array.isArray(value.candidates) || !Array.isArray(value.beliefs) ||
      value.candidates.length > 3 || value.beliefs.length > 3) throw Error('Invalid thought');
  const candidates = value.candidates.map(c => {
    if (!exact(c, ['kind', 'topic', 'content', 'value']) || !KINDS.includes(c.kind) || !text(c.topic, 80) ||
        !text(c.content, 280) || !unit(c.value)) throw Error('Invalid thought candidate');
    return { kind: c.kind, topic: c.topic.trim(), content: c.content.trim(), value: c.value };
  });
  const beliefs = value.beliefs.map(b => {
    if (!exact(b, ['text', 'confidence', 'source']) || !text(b.text, 160) || !unit(b.confidence) ||
        !SOURCES.includes(b.source)) throw Error('Invalid thought belief');
    return { text: b.text.trim(), confidence: b.confidence, source: b.source };
  });
  return { candidates, beliefs };
}

class Thinker {
  constructor({ store, chat, ready, paused, now = Date.now, minGapMs = 60_000 }) {
    Object.assign(this, { store, chat, ready, paused, now, minGapMs });
    this.pending = new Map(); this.running = false; this.lastThoughtAt = null; this.controller = null;
  }
  trigger(reason, detail) { this.pending.set(reason, detail); }
  cancel() { this.controller?.abort(); }
  clear() { this.pending.clear(); }
  prompt(triggers) {
    const { store } = this;
    const all = store.topics({ includeSuppressed: true });
    return JSON.stringify({
      triggers: triggers.map(([reason, detail]) => detail === undefined ? { reason } : { reason, detail }),
      events: store.events({ limit: EVENT_LIMIT }).map(({ at, kind, data }) => ({ at, kind, data })),
      topics: all.filter(t => !t.suppressed).sort((a, b) => b.weight - a.weight).slice(0, TOPIC_LIMIT)
        .map(t => ({ label: t.label, kind: t.kind, weight: t.weight })),
      suppressed: all.filter(t => t.suppressed).map(t => t.label),
      beliefs: topBeliefs(store.beliefs(), BELIEF_LIMIT).map(b => ({ text: b.text, confidence: b.confidence, source: b.source })),
    });
  }
  async step() {
    if (this.running) return null;
    this.running = true;
    try {
      if (this.pending.size === 0 || this.paused()) return null;
      if (this.lastThoughtAt !== null && this.now() - this.lastThoughtAt < this.minGapMs) return null;
      if (!await this.ready() || this.paused()) return null;
      const triggers = [...this.pending];
      const controller = this.controller = new AbortController();
      this.lastThoughtAt = this.now();
      const raw = await this.chat({ messages: [{ role: 'system', content: SYSTEM },
        { role: 'user', content: this.prompt(triggers) }], schema: THOUGHT_SCHEMA }, controller.signal);
      if (controller.signal.aborted) return null;
      const thought = validate(JSON.parse(raw));
      for (const [reason, detail] of triggers) if (this.pending.has(reason) && this.pending.get(reason) === detail) this.pending.delete(reason);
      return thought;
    } catch { return null; } finally { this.running = false; this.controller = null; }
  }
}

module.exports = { Thinker, THOUGHT_SCHEMA, validate, topBeliefs };
