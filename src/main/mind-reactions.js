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
// Strong phrases only ever mean "stop this topic", so they count anywhere in a reply to her line.
const STRONG_DISMISS = [
  /\bstop (talking|bringing) (about|up)\b/g,
  /\bstop bringing (that|it|this) up\b/g,
  /\bnever bring (that|it|this) up\b/g,
  /\benough with\b/g,
  /\bdeja de (hablar|mencionar)\b/g,
  /\bya basta\b/g,
  /\bno quiero hablar de eso\b/g,
  /\bpara de falar\b/g,
  /\barrete de parler\b/g,
];
// Weak phrases also appear in ordinary requests ("drop it in the folder"), so they count only in a short reply.
const WEAK_DISMISS = [
  /\bforget (that|it|about)\b/g,
  /\bdrop (it|that)\b/g,
  /\bi don'?t care\b/g,
  /\bnot interested\b/g,
  /\bolvid(a|ate|alo|ala)\b/g,
  /\bdeja eso\b/g,
  /\bno me interesa\b/g,
  /\besquec(e|er|a)\b/g,
  /\bnao me interessa\b/g,
  /\barrete\b/g,
  /\boublie\b/g,
];
// "don't forget it", "no olvides", "never drop it": a negated dismissal word is not a dismissal.
const NEGATED = /\b(?:don'?t|do not|never|no|nao|ne)\s+$/;
const SHORT_REPLY_WORDS = 6;

// A whole message that is nothing but a dismissal or "later" phrase, with a little filler around it.
const FILLER = '(?:ok|okay|ugh|uh|um|hmm|hey|please|pls|sorry|seriously|honestly|just|nah|no|bueno|vale|ya|stella|boss|' +
  'por favor|perdon|desculpa|already)';
const DISMISS_PHRASE = '(?:forget (?:that|it|this|about (?:that|it|this))|drop (?:it|that|this)|' +
  'stop (?:talking about|bringing up|mentioning) (?:that|it|this)|stop bringing (?:that|it|this) up|' +
  "enough (?:with (?:that|it|this)|already)|(?:i'?m )?not interested|i don'?t care|" +
  'olvid(?:a|ate|alo|ala)(?: de)?(?: eso| esto)?|deja eso|ya basta(?: con eso)?|basta ya|no me interesa|' +
  'esquec(?:e|er|a)(?: isso| disso)?|para de falar(?: disso| nisso)?|nao me interessa|' +
  'oublie(?: ca)?|arrete(?: avec ca| de parler de ca)?)';
const LATER_PHRASE = "(?:not now|not right now|maybe later|later|another time|i'?m busy|busy right now|" +
  'ahora no|mas tarde|luego|despues|otro dia|dame un minuto|estoy ocupad[oa]|' +
  'agora nao|mais tarde|depois|plus tard|pas maintenant)';
const standalone = phrase =>
  new RegExp(String.raw`^(?:${FILLER}[,.!\s]+)*${phrase}(?:[,.!\s]+(?:${phrase}|${FILLER}))*[.!\s]*$`);
const CORRECTION_PHRASE = "(?:(?:that'?s|that is|it'?s|it is) (?:wrong|not true|incorrect|not right)|not quite|" +
  'eso no es (?:cierto|verdad|asi)|no es asi|te equivocas|estas equivocad[oa]|eso es falso)';
const CORRECTION = new RegExp(String.raw`^(?:${FILLER}[,.!\s]+)*${CORRECTION_PHRASE}[.!\s]*$`);
// A correction phrase that opens a longer reply ("eso no es cierto, fui a clase"): the phrase, then punctuation and a space.
const CORRECTION_PREFIX = new RegExp(String.raw`^((?:${FILLER}[,.!\s]+)*${CORRECTION_PHRASE})[,.!;:]*\s+(?=\S)`);
const STANDALONE_LATER = standalone(LATER_PHRASE);
const STANDALONE_REACTION = standalone(`(?:${DISMISS_PHRASE}|${LATER_PHRASE})`);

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

const wordCount = norm => norm.split(/\s+/).filter(Boolean).length;
const isCommand = text => /^\s*\//.test(String(text));
// True when a rule matches somewhere that is not directly negated ("don't forget it").
function hit(rules, norm) {
  return rules.some(re => [...norm.matchAll(re)].some(m => !NEGATED.test(norm.slice(0, m.index))));
}

// Full classification of a reply to her line (the reply carried her line's replyTo).
async function classifyReaction({ text, latencyMs, embedFn = embed }) {
  if (text === null || text === undefined) return 'ignored';
  if (isCommand(text)) return null;
  const norm = normalize(text).trim();
  const words = wordCount(norm);
  if (hit(STRONG_DISMISS, norm) || (words <= SHORT_REPLY_WORDS && hit(WEAK_DISMISS, norm))) return 'dismissed';
  if (STANDALONE_LATER.test(norm)) return 'later';
  if (words <= SHORT_REPLY_WORDS && CORRECTION.test(norm)) return 'correction';

  try {
    const vec = await embedFn(String(text));
    if (Array.isArray(vec)) {
      const protos = await prototypeVectors(embedFn);
      if (protos.some((p) => cosine(vec, p) >= DISMISS_THRESHOLD)) return 'dismissed';
    }
  } catch { /* embeddings are optional */ }

  return words <= SHORT_MAX_WORDS ? 'short' : 'engaged';
}

// A message without her line's replyTo: only a short standalone dismissal or "later" phrase is a reaction.
function standaloneReaction(text) {
  if (typeof text !== 'string' || isCommand(text)) return null;
  const norm = normalize(text).trim();
  if (!norm || wordCount(norm) > SHORT_REPLY_WORDS) return null;
  if (CORRECTION.test(norm)) return 'correction';
  if (!STANDALONE_REACTION.test(norm)) return null;
  if (hit(STRONG_DISMISS, norm) || hit(WEAK_DISMISS, norm)) return 'dismissed';
  return STANDALONE_LATER.test(norm) ? 'later' : null;
}

// The rest of a reply that starts with a correction phrase and goes on, in the reply's own wording; otherwise null.
function correctionRest(text) {
  if (typeof text !== 'string' || isCommand(text)) return null;
  const trimmed = text.trim();
  const match = CORRECTION_PREFIX.exec(normalize(trimmed));
  if (!match) return null;
  // Normalizing only strips accents and lowercases, so whitespace-separated words line up with the original.
  const skip = match[1].split(/\s+/).filter(Boolean).length;
  const rest = trimmed.split(/\s+/).slice(skip).join(' ').trim();
  return rest || null;
}

module.exports = { classifyReaction, standaloneReaction, correctionRest, DISMISS_PROTOTYPES };
