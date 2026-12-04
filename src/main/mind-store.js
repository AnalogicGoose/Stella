'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86_400_000;
const EVENT_RETENTION_DAYS = 120;
const MOMENT_GAP_RETENTION_DAYS = 7;
const EVENT_KINDS = ['presence', 'activity', 'talk', 'told', 'session'];
const TOPIC_KINDS = ['interest', 'habit', 'question', 'project', 'share', 'want', 'activity'];
const GAP_STATUSES = ['open', 'asked', 'answered', 'dropped'];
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

function gapFrom(row) {
  return row && {
    id: Number(row.id), question: row.question, subject: row.subject, value: row.value,
    source: row.source, status: row.status, askedCount: row.asked_count, occurrence: row.occurrence ?? null,
    createdAt: row.created_at, askedAt: row.asked_at, answeredAt: row.answered_at,
  };
}

const normalizeQuestion = text => String(text).toLowerCase().replace(/\s+/g, ' ').trim();

// Stella's persistent mind: compact events, weighted topics and beliefs.
// Never stores transcripts; activity events may carry a capped window title. Event data is small JSON only.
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
      CREATE TABLE IF NOT EXISTS gaps (
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
        question TEXT NOT NULL, subject TEXT, value REAL NOT NULL, source TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', asked_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, asked_at INTEGER, answered_at INTEGER, occurrence TEXT);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
      `);
    // Databases created before per-occurrence gaps lack the column.
    if (!this.db.prepare('PRAGMA table_info(gaps)').all().some(c => c.name === 'occurrence')) {
      this.db.exec('ALTER TABLE gaps ADD COLUMN occurrence TEXT');
    }
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS gaps_occurrence ON gaps(occurrence)');
  }

  record(kind, data) {
    if (!EVENT_KINDS.includes(kind)) throw Error(`Invalid event kind: ${kind}`);
    const result = this.db.prepare('INSERT INTO events(at,kind,data) VALUES (?,?,?)').run(this.now(), kind, json(data));
    return Number(result.lastInsertRowid);
  }

  // True when an earlier activity event carried exactly this subject.
  hasActivitySubject(subject) {
    return this.db.prepare("SELECT 1 FROM events WHERE kind='activity' AND json_extract(data,'$.subject') = ? LIMIT 1")
      .get(subject) !== undefined;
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

  // With an occurrence key (a moment that fires again), each occurrence gets its own gap row; the same key
  // returns that row unchanged. Without one, gaps upsert by normalized question.
  gap({ question, subject = null, value, source, key: occurrence = null }) {
    if (occurrence != null) {
      this.db.prepare(`INSERT INTO gaps(key,question,subject,value,source,created_at,occurrence) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT DO NOTHING`)
        .run(`occurrence:${occurrence}`, question, subject, value, source, this.now(), String(occurrence));
      return gapFrom(this.db.prepare('SELECT * FROM gaps WHERE occurrence=?').get(String(occurrence)));
    }
    const key = normalizeQuestion(question);
    // Existing gaps are kept as they are: dropped/answered stay so, open ones keep their first wording.
    this.db.prepare(`INSERT INTO gaps(key,question,subject,value,source,created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=MAX(gaps.value, excluded.value)
      WHERE gaps.status IN ('open','asked')`)
      .run(key, question, subject, value, source, this.now());
    return gapFrom(this.db.prepare('SELECT * FROM gaps WHERE key=?').get(key));
  }

  gaps({ status } = {}) {
    const rows = status == null
      ? this.db.prepare('SELECT * FROM gaps ORDER BY id DESC').all()
      : this.db.prepare('SELECT * FROM gaps WHERE status=? ORDER BY id DESC').all(status);
    return rows.map(gapFrom);
  }

  getGap(id) {
    return gapFrom(this.db.prepare('SELECT * FROM gaps WHERE id=?').get(id)) ?? null;
  }

  setGap(id, status) {
    if (!GAP_STATUSES.includes(status)) throw Error(`Invalid gap status: ${status}`);
    const at = this.now();
    if (status === 'asked') {
      this.db.prepare("UPDATE gaps SET status='asked', asked_count=asked_count+1, asked_at=? WHERE id=?").run(at, id);
    } else if (status === 'answered') {
      this.db.prepare("UPDATE gaps SET status='answered', answered_at=? WHERE id=?").run(at, id);
    } else {
      this.db.prepare('UPDATE gaps SET status=? WHERE id=?').run(status, id);
    }
    return gapFrom(this.db.prepare('SELECT * FROM gaps WHERE id=?').get(id));
  }

  // Undoes an ask ("later"): an asked gap goes back to open and the ask is not counted. Other statuses are kept.
  unask(id) {
    this.db.prepare("UPDATE gaps SET status='open', asked_count=MAX(0, asked_count-1) WHERE id=? AND status='asked'").run(id);
    return gapFrom(this.db.prepare('SELECT * FROM gaps WHERE id=?').get(id));
  }

  getState(key) {
    const row = this.db.prepare('SELECT value FROM state WHERE key=?').get(key);
    return row ? parse(row.value) : null;
  }

  setState(key, value) {
    this.db.prepare('INSERT INTO state(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, json(value));
  }

  // Events and settled (answered or dropped) gaps are kept 120 days; moment gaps, bound to one occurrence, 7 days.
  // Returns the number of events deleted.
  prune() {
    const now = this.now();
    const cutoff = now - EVENT_RETENTION_DAYS * DAY;
    this.db.prepare(`DELETE FROM gaps WHERE status IN ('answered','dropped')
      AND COALESCE(answered_at, asked_at, created_at) < ?`).run(cutoff);
    this.db.prepare("DELETE FROM gaps WHERE source='moment' AND created_at < ?").run(now - MOMENT_GAP_RETENTION_DAYS * DAY);
    return Number(this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff).changes);
  }

  clear() {
    this.db.exec('DELETE FROM events; DELETE FROM topics; DELETE FROM beliefs; DELETE FROM gaps; DELETE FROM state; VACUUM;');
  }

  close() { this.db.close(); }
}

module.exports = { MindStore };
