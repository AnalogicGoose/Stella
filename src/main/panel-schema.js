'use strict';

// Validates stella_panel calls. Blocks are plain data: the panel page turns them into DOM nodes and never renders markup.
const OPERATIONS = ['open', 'update', 'close', 'list'];
const SIZES = { small: 360, medium: 480, large: 720 };
const PLACES = ['beside-stella', 'beside-window', 'center'];
const BLOCK_TYPES = ['text', 'steps', 'table'];
const LIMITS = { id: 40, title: 60, blocks: 12, text: 1500, stepItems: 10, stepItem: 120, tableColumns: 6, tableRows: 12, tableCell: 60 };

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// Control characters go, except newlines inside text blocks (her rich-text uses them for paragraphs and lists).
const clean = (s, keepNewlines) => (keepNewlines ? s.replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '') : s.replace(/[\x00-\x1f\x7f-\x9f]/g, '')).trim();
function str(v, what, max, { required = true, keepNewlines = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw Error(`${what} must be text`);
  const s = clean(v, keepNewlines);
  if (required && !s) throw Error(`${what} is empty`);
  if (s.length > max) throw Error(`${what} is longer than ${max} characters`);
  return s;
}
function list(v, what, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw Error(`${what} must be a list`);
  if (v.length > max) throw Error(`${what} has more than ${max} entries`);
  return v;
}

function block(b) {
  if (!isObj(b)) throw Error('not an object');
  if (!BLOCK_TYPES.includes(b.type)) throw Error(`type must be one of ${BLOCK_TYPES.join(', ')}`);
  if (b.type === 'text') return { type: 'text', text: str(b.text, 'text', LIMITS.text, { keepNewlines: true }) };
  if (b.type === 'steps') {
    const items = list(b.items, 'items', LIMITS.stepItems).map((s, i) => str(s, `items[${i}]`, LIMITS.stepItem));
    if (!items.length) throw Error('items is empty');
    return { type: 'steps', items };
  }
  const columns = list(b.columns, 'columns', LIMITS.tableColumns).map((s, i) => str(s, `columns[${i}]`, LIMITS.tableCell));
  if (!columns.length) throw Error('columns is empty');
  const rows = list(b.rows, 'rows', LIMITS.tableRows).map((r, j) => {
    if (!Array.isArray(r)) throw Error(`rows[${j}] must be a list`);
    if (r.length > columns.length) throw Error(`rows[${j}] has more cells than columns`);
    return columns.map((_, k) => str(r[k], `rows[${j}][${k}]`, LIMITS.tableCell, { required: false }));
  });
  return { type: 'table', columns, rows };
}

// One bad block never stops the rest: each failure is reported with its index and reason.
function validateBlocks(blocks) {
  const accepted = [], rejected = [];
  list(blocks, 'blocks', LIMITS.blocks).forEach((b, i) => {
    try { accepted.push(block(b)); }
    catch (error) { rejected.push({ block: i, reason: error.message }); }
  });
  return { blocks: accepted, rejected };
}

function validatePanel(args) {
  if (!isObj(args)) throw Error('Invalid stella_panel arguments.');
  const operation = args.operation;
  if (!OPERATIONS.includes(operation)) throw Error(`operation must be one of ${OPERATIONS.join(', ')}.`);
  if (operation === 'list') return { operation };
  const id = str(args.id, 'id', LIMITS.id, { required: operation !== 'close' });
  if (operation === 'close') return { operation, id };
  const { blocks, rejected } = validateBlocks(args.blocks);
  if (operation === 'update') return { operation, id, blocks, rejected };
  if (!Object.hasOwn(SIZES, args.size)) throw Error(`size must be one of ${Object.keys(SIZES).join(', ')}.`);
  if (!PLACES.includes(args.place)) throw Error(`place must be one of ${PLACES.join(', ')}.`);
  return { operation, id, title: str(args.title, 'title', LIMITS.title, { required: false }), size: args.size, place: args.place, blocks, rejected };
}

// Codex requires every field, so "" and [] mean "none" (unused block fields are ignored by type).
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const string = maxLength => ({ type: 'string', maxLength });
const array = (items, maxItems) => ({ type: 'array', maxItems, items });
const PANEL_SCHEMA = object({
  operation: { type: 'string', enum: OPERATIONS },
  id: string(LIMITS.id),
  title: string(LIMITS.title),
  size: { type: 'string', enum: Object.keys(SIZES) },
  place: { type: 'string', enum: PLACES },
  blocks: array(object({ type: { type: 'string', enum: BLOCK_TYPES }, text: string(LIMITS.text),
    items: array(string(LIMITS.stepItem), LIMITS.stepItems), columns: array(string(LIMITS.tableCell), LIMITS.tableColumns),
    rows: array(array(string(LIMITS.tableCell), LIMITS.tableColumns), LIMITS.tableRows) }), LIMITS.blocks),
});

module.exports = { OPERATIONS, SIZES, PLACES, BLOCK_TYPES, LIMITS, validatePanel, validateBlocks, PANEL_SCHEMA };
