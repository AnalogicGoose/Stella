'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPanelManager } = require('../src/main/panel-manager');

const workArea = { x: 0, y: 0, width: 1920, height: 1032 };

function fakes({ loadFails = false } = {}) {
  const windows = [], timers = [];
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      this.calls = [];
      this.destroyed = false;
      this.visible = false;
      const ipc = new EventEmitter();
      ipc.handlers = new Map();
      ipc.handle = (channel, fn) => ipc.handlers.set(channel, fn);
      this.webContents = Object.assign(new EventEmitter(), { sent: [], ipc,
        send: (channel, payload) => this.webContents.sent.push([channel, payload]),
        setWindowOpenHandler: fn => { this.openHandler = fn; } });
      windows.push(this);
    }
    loadURL(url) { this.calls.push(['loadURL', url]); return loadFails ? Promise.reject(Error('load failed')) : Promise.resolve(); }
    setMenu() {}
    setContentProtection(on) { this.calls.push(['setContentProtection', on]); }
    setAlwaysOnTop(...args) { this.calls.push(['setAlwaysOnTop', ...args]); }
    getBounds() { return { ...this.bounds }; }
    setBounds(b) { this.bounds = { ...b }; this.calls.push(['setBounds', b]); }
    showInactive() { this.visible = true; this.calls.push(['showInactive']); }
    hide() { this.visible = false; this.calls.push(['hide']); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const screen = { getDisplayMatching: () => ({ workArea }) };
  const fakeTimers = { setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: t => { if (t) t.cleared = true; } };
  const links = [];
  const manager = createPanelManager({ BrowserWindow: FakeWindow, screen, display: () => ({ workArea }),
    foreground: () => ({ x: 100, y: 200, width: 800, height: 600 }), openLink: async url => { links.push(url); return { ok: true }; },
    preload: '/p/panel-preload.js', page: 'stella://app/src/renderer/panel.html', timers: fakeTimers });
  return { windows, timers, links, manager };
}

const unused = { text: '', items: [], columns: [], rows: [] };
const text = t => ({ ...unused, type: 'text', text: t });
const open = (id, extra = {}) => ({ operation: 'open', id, title: `Panel ${id}`, size: 'medium', place: 'center', blocks: [text('Hello')], ...extra });
const lastContent = win => win.webContents.sent.filter(([c]) => c === 'panel:content').at(-1)?.[1];
const from = win => ({ sender: win.webContents });

test('open creates a sandboxed, protected, focus-free panel and sends its content', async () => {
  const f = fakes();
  const result = await f.manager.run(open('a', { blocks: [text('Hi'), { ...unused, type: 'steps', items: [] }] }));
  assert.deepEqual(result, { id: 'a', shown: ['text'], rejected: [{ block: 1, reason: 'items is empty' }], open: 1 });
  const [win] = f.windows;
  const o = win.options;
  assert.deepEqual([o.x, o.y, o.width, o.height], [720, 396, 480, 240]);
  assert.equal(o.frame, false); assert.equal(o.show, false); assert.equal(o.skipTaskbar, true); assert.equal(o.focusable, true);
  assert.deepEqual(o.webPreferences, { preload: '/p/panel-preload.js', sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false });
  assert.deepEqual(win.calls.filter(c => c[0] === 'setContentProtection'), [['setContentProtection', true]]);
  assert.deepEqual(win.calls[0], ['setContentProtection', true]);
  assert.ok(win.calls.some(c => c[0] === 'loadURL' && c[1] === 'stella://app/src/renderer/panel.html'));
  assert.ok(win.calls.some(c => c[0] === 'showInactive'));
  assert.deepEqual(win.openHandler(), { action: 'deny' });
  assert.deepEqual(lastContent(win), { id: 'a', title: 'Panel a', blocks: [{ type: 'text', text: 'Hi' }], pinned: false });
});

test('navigation away from the panel page is cancelled', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  let prevented = false;
  f.windows[0].webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});

test('a panel with no valid block is not opened', async () => {
  const f = fakes();
  await assert.rejects(f.manager.run(open('a', { blocks: [text('')] })), /Nothing to show: block 0: text is empty/);
  assert.equal(f.windows.length, 0);
});

test('opening the same id replaces its content in the same window', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  await f.manager.run(open('a', { title: 'New', size: 'large', blocks: [text('Second')] }));
  assert.equal(f.windows.length, 1);
  assert.equal(f.windows[0].bounds.width, 720);
  assert.deepEqual(lastContent(f.windows[0]).blocks, [{ type: 'text', text: 'Second' }]);
  assert.equal(lastContent(f.windows[0]).title, 'New');
});

test('a fifth panel closes the oldest unpinned one; four pinned refuse', async () => {
  const f = fakes();
  for (const id of ['a', 'b', 'c', 'd']) await f.manager.run(open(id));
  f.windows[0].webContents.ipc.emit('panel:pin', from(f.windows[0]), true);
  await f.manager.run(open('e'));
  assert.equal(f.windows[0].destroyed, false);
  assert.equal(f.windows[1].destroyed, true);
  assert.deepEqual((await f.manager.run({ operation: 'list' })).panels.map(p => p.id), ['a', 'c', 'd', 'e']);
  for (const w of f.windows.filter(w => !w.destroyed)) w.webContents.ipc.emit('panel:pin', from(w), true);
  await assert.rejects(f.manager.run(open('f')), /4 pinned panels are open/);
});

test('new panels at the same spot cascade', async () => {
  const f = fakes();
  await f.manager.run(open('a', { place: 'beside-stella' }));
  await f.manager.run(open('b', { place: 'beside-stella' }));
  const [a, b] = f.windows.map(w => w.options);
  assert.deepEqual([b.x, b.y], [a.x - 32, a.y + 32]);
});

test('beside-window places next to the foreground window', async () => {
  const f = fakes();
  await f.manager.run(open('a', { place: 'beside-window' }));
  assert.deepEqual([f.windows[0].options.x, f.windows[0].options.y], [916, 200]);
});

test('update appends blocks up to the panel limit', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  const r = await f.manager.run({ operation: 'update', id: 'a', blocks: Array(12).fill(text('more')) });
  assert.equal(r.shown.length, 11);
  assert.deepEqual(r.rejected, [{ block: 11, reason: 'the panel is full (12 blocks)' }]);
  assert.equal(lastContent(f.windows[0]).blocks.length, 12);
  await assert.rejects(f.manager.run({ operation: 'update', id: 'zz', blocks: [text('x')] }), /No open panel "zz"/);
});

test('close one, close all, and closing an unknown id', async () => {
  const f = fakes();
  await f.manager.run(open('a')); await f.manager.run(open('b')); await f.manager.run(open('c'));
  assert.deepEqual(await f.manager.run({ operation: 'close', id: 'b' }), { closed: 1, open: 2 });
  await assert.rejects(f.manager.run({ operation: 'close', id: 'b' }), /No open panel/);
  assert.deepEqual(await f.manager.run({ operation: 'close', id: '' }), { closed: 2, open: 0 });
  assert.ok(f.windows.every(w => w.destroyed));
});

test('only the panel own page can close, pin, fit or open links', async () => {
  const f = fakes();
  await f.manager.run(open('a')); await f.manager.run(open('b'));
  const [a, b] = f.windows;
  a.webContents.ipc.emit('panel:close', from(b));
  a.webContents.ipc.emit('panel:fit', from(b), 600);
  assert.equal(a.destroyed, false);
  assert.equal(a.bounds.height, 240);
  assert.deepEqual(await a.webContents.ipc.handlers.get('panel:link')(from(b), 'https://example.com'), { ok: false, error: 'Not this panel.' });
  assert.deepEqual(await a.webContents.ipc.handlers.get('panel:link')(from(a), 'https://example.com'), { ok: true });
  assert.deepEqual(f.links, ['https://example.com']);
  a.webContents.ipc.emit('panel:close', from(a));
  assert.equal(a.destroyed, true);
  assert.equal(f.manager.size, 1);
});

test('fit follows the content height within the work area', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  const [win] = f.windows;
  win.webContents.ipc.emit('panel:fit', from(win), 412.2);
  assert.equal(win.bounds.height, 413);
  win.webContents.ipc.emit('panel:fit', from(win), 99999);
  assert.equal(win.bounds.height, 825);
  win.webContents.ipc.emit('panel:fit', from(win), 'tall');
  assert.equal(win.bounds.height, 825);
});

test('on top for its first minute unless pinned', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  const [win] = f.windows;
  assert.ok(win.calls.some(c => c[0] === 'setAlwaysOnTop' && c[1] === true && c[2] === 'floating'));
  const timer = f.timers.at(-1);
  assert.equal(timer.ms, 60000);
  timer.fn();
  assert.deepEqual(win.calls.at(-1), ['setAlwaysOnTop', false]);
  win.webContents.ipc.emit('panel:pin', from(win), true);
  assert.equal(lastContent(win).pinned, true);
  f.timers.at(-1).fn(); // a stale timer never drops a pinned panel
  assert.deepEqual(win.calls.at(-1), ['setAlwaysOnTop', true, 'floating']);
});

test('pause hides panels and refuses new ones; resume shows them again', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  f.manager.setPaused(true);
  assert.equal(f.windows[0].visible, false);
  await assert.rejects(f.manager.run(open('b')), /hidden while a fullscreen app/);
  f.manager.setPaused(false);
  assert.equal(f.windows[0].visible, true);
});

test('a page that fails to load is dropped and the error reported', async () => {
  const f = fakes({ loadFails: true });
  await assert.rejects(f.manager.run(open('a')), /load failed/);
  assert.equal(f.windows[0].destroyed, true);
  assert.equal(f.manager.size, 0);
});

test('a panel the user closes from Windows leaves the list', async () => {
  const f = fakes();
  await f.manager.run(open('a'));
  f.windows[0].destroy();
  assert.deepEqual(await f.manager.run({ operation: 'list' }), { panels: [] });
});
