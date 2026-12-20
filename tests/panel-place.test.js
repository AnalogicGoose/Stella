'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { placePanel, fitHeight, maxHeight } = require('../src/main/panel-place');

const A = { x: 0, y: 0, width: 1920, height: 1032 };
// A second display at 150%: DIP work area left of and above the primary.
const B = { x: -1280, y: -200, width: 1280, height: 680 };
const inside = (r, a) => r.x >= a.x && r.y >= a.y && r.x + r.width <= a.x + a.width && r.y + r.height <= a.y + a.height;

test('center sits in the middle of the work area', () => {
  assert.deepEqual(placePanel({ width: 480, place: 'center', workArea: A }), { x: 720, y: 396, width: 480, height: 240 });
  const b = placePanel({ width: 480, place: 'center', workArea: B });
  assert.deepEqual(b, { x: -880, y: 20, width: 480, height: 240 });
});

test('beside-stella uses the top-right of her display', () => {
  assert.deepEqual(placePanel({ width: 360, place: 'beside-stella', workArea: A }), { x: 1536, y: 72, width: 360, height: 240 });
  assert.ok(inside(placePanel({ width: 720, place: 'beside-stella', workArea: B }), B));
});

test('beside-window picks the side with room, else its roomier inside edge', () => {
  const left = { x: 100, y: 200, width: 800, height: 600 };
  assert.deepEqual(placePanel({ width: 480, place: 'beside-window', workArea: A, foreground: left }), { x: 916, y: 200, width: 480, height: 240 });
  const right = { x: 1100, y: 100, width: 800, height: 600 };
  assert.deepEqual(placePanel({ width: 480, place: 'beside-window', workArea: A, foreground: right }), { x: 604, y: 100, width: 480, height: 240 });
  const wide = { x: 0, y: 0, width: 1920, height: 1032 };
  assert.deepEqual(placePanel({ width: 480, place: 'beside-window', workArea: A, foreground: wide }), { x: 1416, y: 0, width: 480, height: 240 });
  // No foreground window: same as beside-stella.
  assert.deepEqual(placePanel({ width: 360, place: 'beside-window', workArea: A, foreground: null }), placePanel({ width: 360, place: 'beside-stella', workArea: A }));
});

test('a new panel cascades past one already at the same spot', () => {
  const first = placePanel({ width: 360, place: 'beside-stella', workArea: A });
  const second = placePanel({ width: 360, place: 'beside-stella', workArea: A, taken: [first] });
  assert.deepEqual([second.x, second.y], [first.x - 32, first.y + 32]);
  const third = placePanel({ width: 360, place: 'beside-stella', workArea: A, taken: [first, second] });
  assert.deepEqual([third.x, third.y], [first.x - 64, first.y + 64]);
});

test('placement is always clamped inside the work area', () => {
  const offscreen = { x: 1800, y: 1000, width: 400, height: 400 };
  assert.ok(inside(placePanel({ width: 720, place: 'beside-window', workArea: A, foreground: offscreen }), A));
  const tiny = { x: 0, y: 0, width: 300, height: 200 };
  const r = placePanel({ width: 720, place: 'center', workArea: tiny });
  assert.deepEqual(r, { x: 0, y: 20, width: 300, height: 160 }); // 80% of the height, centred, never wider than the area
});

test('fitHeight keeps the top, caps at 80% and stays inside', () => {
  assert.equal(maxHeight(A), 825);
  assert.deepEqual(fitHeight({ x: 100, y: 100, width: 480, height: 240 }, 412.4, A), { x: 100, y: 100, width: 480, height: 413 });
  assert.deepEqual(fitHeight({ x: 100, y: 100, width: 480, height: 240 }, 5000, A), { x: 100, y: 100, width: 480, height: 825 });
  assert.deepEqual(fitHeight({ x: 100, y: 900, width: 480, height: 100 }, 400, A), { x: 100, y: 632, width: 480, height: 400 });
  assert.deepEqual(fitHeight({ x: 100, y: 100, width: 480, height: 240 }, 10, A).height, 80);
});
