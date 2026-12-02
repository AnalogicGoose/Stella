'use strict';

const { embed, cosine } = require('./mind-embed');

const DISMISS_THRESHOLD = 0.82;
const SHORT_MAX_WORDS = 3;

// Mixed-language phrases a person uses to shut a topic down. Compared by
// embedding similarity when no keyword rule matched.
const DISMISS_PROTOTYPES = [
  'forget that, I do not want to talk about it',
  'please never bring that up again',
  'I am not interested in that topic at all',
  'stop talking about that, enough already',
  'olvida eso, no quiero hablar de eso',
  'no me interesa ese tema, deja de mencionarlo',
  'esquece isso, não quero falar sobre isso',
  'para de falar disso, não me interessa',
  'oublie ça, je ne veux plus en parler',
  'arrête de parler de ça, ça ne m\'intéresse pas',
];

// Rules run against normalized text: lowercase, accents stripped, ’ -> '.
const DISMISS_RULES = [
  /\bforget (that|it|about)\b/,
  /\bdrop (it|that)\b/,
  /\bstop (talking|bringing) (about|up)\b/,
  /\benough with\b/,
  /\bi don'?t care about\b/,
  /\bnot interested\b/,
  /\bolvid(a|ate|alo|ala)\b/,
  /\bdeja (de hablar|eso)\b/,
  /\bya basta\b/,
  /\bno me interesa\b/,
  /\besquece\b/,
  /\bpara de falar\b/,
  /\bnao me interessa\b/,
  /\barrete\b/,
  /\boublie\b/,
];

const LATER_RULES = [
  /\bnot now\b/,
  /\blater\b/,
  /\bbusy\b/,
  /\bahora no\b/,
  /\bmas tarde\b/,
  /\bdame un minuto\b/,
  /\bagora nao\b/,
  /\bplus tard\b/,
];

function normalize(text) {
  return String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\u2019/g, "'");
}

const prototypeCache = new WeakMap();

function prototypeVectors(embedFn) {
  let pending = prototypeCache.get(embedFn);
  if (!pending) {
    pending = Promise.all(DISMISS_PROTOTYPES.map((p) => embedFn(p))).then((vecs) => {
      const usable = vecs.filter(Array.isArray);
      if (usable.length === 0) prototypeCache.delete(embedFn); // retry later, do not cache a failure
      return usable;
    }, () => { prototypeCache.delete(embedFn); return []; });
    prototypeCache.set(embedFn, pending);
  }
  return pending;
}

async function classifyReaction({ text, latencyMs, embedFn = embed }) {
  if (text === null || text === undefined) return 'ignored';
  const norm = normalize(text).trim();
  if (DISMISS_RULES.some((re) => re.test(norm))) return 'dismissed';
  if (LATER_RULES.some((re) => re.test(norm))) return 'later';

  try {
    const vec = await embedFn(String(text));
    if (Array.isArray(vec)) {
      const protos = await prototypeVectors(embedFn);
      if (protos.some((p) => cosine(vec, p) >= DISMISS_THRESHOLD)) return 'dismissed';
    }
  } catch { /* embeddings are optional */ }

  const words = norm.split(/\s+/).filter(Boolean).length;
  return words <= SHORT_MAX_WORDS ? 'short' : 'engaged';
}

module.exports = { classifyReaction, DISMISS_PROTOTYPES };
