'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CodexTools } = require('../src/main/codex-tools');

const settings = () => ({ lang: 'en' });
const args = { operation: 'list', id: '', title: '', size: 'small', place: 'center', blocks: [] };

test('stella_panel is offered only with a panel manager, with a strict schema and a short description', () => {
  assert.equal(new CodexTools({ settings }).specs().some(row => row.name === 'stella_panel'), false);
  const spec = new CodexTools({ settings, panels: { run: async () => ({}) } }).specs().find(row => row.name === 'stella_panel');
  assert.ok(spec);
  assert.ok(Buffer.byteLength(spec.description) <= 450, `${Buffer.byteLength(spec.description)} bytes`);
  // Display only, like stella_draw: no requestEvidence (that guard refuses "explain…" requests, which panels are for).
  assert.deepEqual(spec.inputSchema.required, ['operation', 'id', 'title', 'size', 'place', 'blocks']);
  const walk = schema => {
    if (schema.type === 'object') { assert.deepEqual(schema.required, Object.keys(schema.properties)); Object.values(schema.properties).forEach(walk); }
    if (schema.type === 'array') walk(schema.items);
  };
  walk(spec.inputSchema);
});

test('stella_panel runs through the manager after the turn check', async () => {
  const calls = [], order = [];
  const tools = new CodexTools({ settings, panels: { run: async a => { order.push('run'); calls.push(a); return { panels: [] }; } } });
  const check = () => order.push('check');
  assert.deepEqual(await tools.execute('stella_panel', args, { check, signal: new AbortController().signal }), { panels: [] });
  assert.equal(calls[0], args);
  assert.deepEqual(order, ['check', 'run']);
  await assert.rejects(tools.execute('stella_panel', { operation: 'list' }, { check, signal: new AbortController().signal }), /Invalid Stella tool arguments/);
  const stale = () => { throw Error('stale turn'); };
  await assert.rejects(tools.execute('stella_panel', args, { check: stale, signal: new AbortController().signal }), /stale turn/);
  assert.equal(calls.length, 1);
});

test('her instructions point at panels only when she has them', () => {
  const without = new CodexTools({ settings }).instructions();
  assert.match(without, /cannot show free-standing pictures/);
  assert.doesNotMatch(without, /stella_panel/);
  const withPanels = new CodexTools({ settings, panels: { run: async () => ({}) } }).instructions();
  assert.match(withPanels, /Use stella_panel to show text, steps or a table/);
  assert.match(withPanels, /cannot show pictures, diagrams or animations yet/);
  assert.doesNotMatch(withPanels, /cannot show free-standing/);
});
