'use strict';

const { base } = require('./ollama');

// Local embeddings through Ollama, used to match topics and reactions by meaning.
// Everything fails soft: callers get null and fall back to word overlap.

const MODEL = 'nomic-embed-text';
const TIMEOUT_MS = 15000;

async function embed(text, { fetchImpl = fetch, signal } = {}) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const deadline = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetchImpl(`${base()}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, input: text, keep_alive: '5m' }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return null;
    const vector = (await res.json())?.embeddings?.[0];
    if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) return null;
    return vector;
  } catch {
    return null;
  }
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const words = text => new Set(String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  .split(' ').filter(w => w.length > 2));

function jaccard(a, b) {
  const left = words(a), right = words(b);
  const union = new Set([...left, ...right]);
  if (!left.size || !right.size) return 0;
  return [...left].filter(w => right.has(w)).length / union.size;
}

function relatedness(a, b) {
  // Mixed case (only one side has an embedding) uses the word-overlap fallback.
  if (a?.embedding && b?.embedding) return cosine(a.embedding, b.embedding);
  return jaccard(a?.label, b?.label);
}

module.exports = { embed, cosine, relatedness };
