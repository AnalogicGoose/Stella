'use strict';
const MIN_PULL = 0.05;

// Candidates add pull that decays over time; the strongest one speaks once it crosses the threshold.
class Urge {
  constructor({ now = Date.now, halfLifeMs = 20 * 60_000, threshold = 1, guardMs = 45_000 } = {}) {
    this.now = now; this.halfLifeMs = halfLifeMs; this.threshold = threshold; this.guardMs = guardMs;
    this.items = new Map(); this.lastSpoke = null;
  }
  add(c) {
    this.items.set(c.topicId, { ...c, basePull: c.value * c.weight * c.novelty * 2, addedAt: this.now() });
  }
  decayed(item) {
    return item.basePull * 0.5 ** (Math.max(0, this.now() - item.addedAt) / this.halfLifeMs);
  }
  current() {
    const out = [];
    for (const [id, item] of this.items) {
      const pull = this.decayed(item);
      if (pull < MIN_PULL) { this.items.delete(id); continue; }
      const { basePull, addedAt, ...rest } = item;
      out.push({ ...rest, pull });
    }
    return out;
  }
  ready() {
    if (this.lastSpoke !== null && this.now() - this.lastSpoke < this.guardMs) return null;
    let best = null;
    for (const c of this.current()) if (!best || c.pull > best.pull) best = c;
    return best && best.pull >= this.threshold ? best : null;
  }
  spoke(topicId) { this.lastSpoke = this.now(); this.items.delete(topicId); }
  drop(topicId) { this.items.delete(topicId); }
  clear() { this.items.clear(); }
}

module.exports = { Urge };
