'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePanel, validateBlocks, PANEL_SCHEMA, LIMITS } = require('../src/main/panel-schema');

const unused = { text: '', items: [], columns: [], rows: [] };
const text = t => ({ ...unused, type: 'text', text: t });
const steps = items => ({ ...unused, type: 'steps', items });
const table = (columns, rows) => ({ ...unused, type: 'table', columns, rows });
const open = (extra = {}) => ({ operation: 'open', id: 'blackhole', title: 'Black holes', size: 'medium', place: 'center', blocks: [text('Gravity wins.')], ...extra });

test('open keeps id, title, size, place and cleaned blocks', () => {
  const out = validatePanel(open({ blocks: [text('  Line one\r\nLine two\x07  '), steps(['Fall in']), table(['A', 'B'], [['1']])] }));
  assert.deepEqual(out, { operation: 'open', id: 'blackhole', title: 'Black holes', size: 'medium', place: 'center', rejected: [],
    blocks: [{ type: 'text', text: 'Line one\nLine two' }, { type: 'steps', items: ['Fall in'] }, { type: 'table', columns: ['A', 'B'], rows: [['1', '']] }] });
});

test('a bad block is reported and the others are kept', () => {
  const out = validatePanel(open({ blocks: [text(''), text('ok'), steps([]), table([], []), { type: 'image' }, 'x'] }));
  assert.deepEqual(out.blocks, [{ type: 'text', text: 'ok' }]);
  assert.deepEqual(out.rejected.map(r => r.block), [0, 2, 3, 4, 5]);
  assert.match(out.rejected[0].reason, /text is empty/);
  assert.match(out.rejected[3].reason, /type must be one of/);
});

test('limits are enforced per field', () => {
  const r = validateBlocks([text('x'.repeat(LIMITS.text + 1)), steps(Array(LIMITS.stepItems + 1).fill('a')),
    table(['a'], [['a', 'b']]), table(['a'], [['y'.repeat(LIMITS.tableCell + 1)]])]);
  assert.equal(r.blocks.length, 0);
  assert.match(r.rejected[0].reason, /longer than 1500/);
  assert.match(r.rejected[1].reason, /more than 10/);
  assert.match(r.rejected[2].reason, /more cells than columns/);
  assert.throws(() => validateBlocks(Array(LIMITS.blocks + 1).fill(text('a'))), /more than 12/);
});

test('control characters never reach titles, steps or cells', () => {
  const out = validatePanel(open({ title: 'A\nB\u0085', blocks: [steps(['x\ty']), table(['c\x00'], [['d\x1b']])] }));
  assert.equal(out.title, 'AB');
  assert.deepEqual(out.blocks[0].items, ['xy']);
  assert.deepEqual(out.blocks[1], { type: 'table', columns: ['c'], rows: [['d']] });
});

test('operations: list needs nothing, close allows an empty id, update needs one', () => {
  assert.deepEqual(validatePanel({ operation: 'list', id: '', title: '', size: 'small', place: 'center', blocks: [] }), { operation: 'list' });
  assert.deepEqual(validatePanel({ operation: 'close', id: '', blocks: [] }), { operation: 'close', id: '' });
  assert.throws(() => validatePanel({ operation: 'update', id: '', blocks: [] }), /id is empty/);
  assert.deepEqual(validatePanel({ operation: 'update', id: 'p', blocks: [text('more')] }), { operation: 'update', id: 'p', blocks: [{ type: 'text', text: 'more' }], rejected: [] });
});

test('bad operation, size, place or id are refused', () => {
  assert.throws(() => validatePanel(null), /Invalid/);
  assert.throws(() => validatePanel(open({ operation: 'draw' })), /operation must be/);
  assert.throws(() => validatePanel(open({ size: 'huge' })), /size must be/);
  assert.throws(() => validatePanel(open({ size: 'toString' })), /size must be/);
  assert.throws(() => validatePanel(open({ place: 'top' })), /place must be/);
  assert.throws(() => validatePanel(open({ id: 'x'.repeat(41) })), /longer than 40/);
  assert.throws(() => validatePanel(open({ id: 5 })), /must be text/);
});

test('the Codex schema requires every field and stays small', () => {
  assert.deepEqual(PANEL_SCHEMA.required, ['operation', 'id', 'title', 'size', 'place', 'blocks']);
  assert.deepEqual(PANEL_SCHEMA.properties.blocks.items.required, ['type', 'text', 'items', 'columns', 'rows']);
  assert.ok(Buffer.byteLength(JSON.stringify(PANEL_SCHEMA)) < 1100);
});
