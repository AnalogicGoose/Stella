'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86_400_000;
const EVENT_RETENTION_DAYS = 120;
const EVENT_KINDS = ['presence', 'activity', 'talk', 'told'];
const TOPIC_KINDS = ['interest', 'habit', 'question', 'project', 'share', 'want', 'activity'];
const MIN_WEIGHT = 0.05;
const MAX_WEIGHT = 3;

const json = value => JSON.stringify(value ?? null);
const parse = text => (text == null ? null : JSON.parse(text));

function topicFrom(row) {
  return row && {
    id: Number(row.id), key: row.key, kind: row.kind, label: row.label,
    embedding: parse(row.embedding), weight: row.weight,
    suppressed: row.suppressed === 1, suppressedAt: row.suppressed_at,
    origin: row.origin, lastRaised: row.last_raised, raisedCount: row.raised_count,
  };
}

function beliefFrom(row) {
  return row && {
    id: Number(row.id), text: row.text, data: parse(row.data), confidence: row.confidence,
    source: row.source, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

// Stella's persistent mind: compact events, weighted topics and beliefs.
// Never stores transcripts or titles; event data is small JSON only.
class MindStore {
  constructor({ file, now = Date.now }) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA secure_delete=ON;
      PRAGMA journal_mode=DELETE;
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
        kind TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_at ON events(at);
      CREATE TABLE IF NOT EXISTS topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL, label TEXT NOT NULL, embedding TEXT,
        weight REAL NOT NULL DEFAULT 1, suppressed INTEGER NOT NULL DEFAULT 0,
        suppressed_at INTEGER, origin INTEGER, last_raised INTEGER,
        raised_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS beliefs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL UNIQUE,
        data TEXT, confidence REAL NOT NULL, source TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL);
      `);
  }

  record(kind, data) {
    if (!EVENT_KINDS.includes(kind)) throw Error(`Invalid event kind: ${kind}`);
    const result = this.db.prepare('INSERT INTO events(at,kind,data) VALUES (?,?,?)').run(this.now(), kind, json(data));
    return Number(result.lastInsertRowid);
  }

  events({ since, kind, limit } = {}) {
    const where = [];
    const args = [];
    if (since != null) { where.push('at >= ?'); args.push(since); }
    if (kind != null) { where.push('kind = ?'); args.push(kind); }
    // With a limit, return the most recent rows, still in chronological order.
    let sql = `SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC`;
    if (limit != null) { sql += ' LIMIT ?'; args.push(Math.max(1, Math.floor(limit))); }
    return this.db.prepare(sql).all(...args).reverse()
      .map(row => ({ id: Number(row.id), at: row.at, kind: row.kind, data: parse(row.data) }));
  }

  topic({ key, kind, label, embedding = null }) {
    if (!TOPIC_KINDS.includes(kind)) throw Error(`Invalid topic kind: ${kind}`);
    this.db.prepare(`INSERT INTO topics(key,kind,label,embedding) VALUES (?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET kind=excluded.kind, label=excluded.label,
        embedding=COALESCE(excluded.embedding, topics.embedding)`)
      .run(key, kind, label, embedding ? json(embedding) : null);
    return topicFrom(this.db.prepare('SELECT * FROM topics WHERE key=?').get(key));
  }

  topics({ includeSuppressed = false } = {}) {
    const where = includeSuppressed ? '' : 'WHERE suppressed=0';
    return this.db.prepare(`SELECT * FROM topics ${where} ORDER BY id`).all().map(topicFrom);
  }

  adjust(topicId, delta) {
    this.db.prepare('UPDATE topics SET weight=MIN(?, MAX(?, weight + ?)) WHERE id=?')
      .run(MAX_WEIGHT, MIN_WEIGHT, delta, topicId);
    return topicFrom(this.db.prepare('SELECT * FROM topics WHERE id=?').get(topicId));
  }

  raised(topicId) {
    this.db.prepare('UPDATE topics SET last_raised=?, raised_count=raised_count+1 WHERE id=?').run(this.now(), topicId);
  }

  suppress(topicId, origin = null) {
    this.db.prepare('UPDATE topics SET suppressed=1, suppressed_at=?, origin=? WHERE id=?')
      .run(this.now(), origin, topicId);
  }

  restore(topicId) {
    const result = this.db.prepare(`UPDATE topics SET suppressed=0, suppressed_at=NULL, origin=NULL
      WHERE suppressed=1 AND (id=? OR origin=?)`).run(topicId, topicId);
    return Number(result.changes) > 0;
  }

  belief({ text, data, confidence, source }) {
    const at = this.now();
    // A forgotten belief (deleted=1) stays forgotten: the upsert leaves it untouched.
    this.db.prepare(`INSERT INTO beliefs(text,data,confidence,source,created_at,updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(text) DO UPDATE SET data=excluded.data, confidence=excluded.confidence,
        source=excluded.source, updated_at=excluded.updated_at WHERE beliefs.deleted=0`)
      .run(text, json(data), confidence, source, at, at);
    return beliefFrom(this.db.prepare('SELECT * FROM beliefs WHERE text=?').get(text));
  }

  beliefs() {
    return this.db.prepare('SELECT * FROM beliefs WHERE deleted=0 ORDER BY id').all().map(beliefFrom);
  }

  forgetBelief(id) {
    return Number(this.db.prepare('UPDATE beliefs SET deleted=1 WHERE id=? AND deleted=0').run(id).changes) > 0;
  }

  prune() {
    const cutoff = this.now() - EVENT_RETENTION_DAYS * DAY;
    return Number(this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff).changes);
  }

  clear() {
    this.db.exec('DELETE FROM events; DELETE FROM topics; DELETE FROM beliefs; VACUUM;');
  }

  close() { this.db.close(); }
}

module.exports = { MindStore };
