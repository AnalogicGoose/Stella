'use strict';
const path = require('node:path');
const { validatePanel, SIZES, LIMITS } = require('./panel-schema');
const { placePanel, fitHeight } = require('./panel-place');

// Her free-standing panels (stella_panel). Each is an opaque, frameless, sandboxed window created on demand and destroyed
// on close, so nothing runs while none is open. Content is validated data (panel-schema.js); the page draws it with DOM
// nodes only. Panels are kept out of screen captures, like the guide layer, so her own screen reading never sees them.
const defaultPreload = path.join(__dirname, '..', 'panel-preload.js');
const defaultPage = 'stella://app/src/renderer/panel.html';
const MAX_OPEN = 4;
const ON_TOP_MS = 60 * 1000;

function createPanelManager({ BrowserWindow, screen, display, foreground = () => null, openLink = async () => ({ ok: false }),
  preload = defaultPreload, page = defaultPage, limit = MAX_OPEN, onTopMs = ON_TOP_MS, timers = { setTimeout, clearTimeout } }) {
  const panels = new Map(); // id -> entry
  let paused = false, seq = 0;
  const alive = e => Boolean(e && !e.win.isDestroyed());
  const content = e => ({ id: e.id, title: e.title, blocks: e.blocks, pinned: e.pinned });
  const push = e => { if (alive(e) && e.ready) e.win.webContents.send('panel:content', content(e)); };

  function drop(entry) {
    if (panels.get(entry.id) === entry) panels.delete(entry.id);
    timers.clearTimeout(entry.onTopTimer);
    if (!entry.win.isDestroyed()) entry.win.destroy();
  }

  // On top for its first minute or while pinned, then an ordinary window.
  function raise(entry) {
    timers.clearTimeout(entry.onTopTimer);
    entry.win.setAlwaysOnTop(true, 'floating');
    entry.onTopTimer = timers.setTimeout(() => { if (alive(entry) && !entry.pinned) entry.win.setAlwaysOnTop(false); }, onTopMs);
    entry.onTopTimer?.unref?.();
  }

  function create(entry, bounds) {
    const win = new BrowserWindow({ ...bounds, minWidth: 280, minHeight: 80,
      title: `Stella — ${entry.title || entry.id}`, frame: false, show: false, skipTaskbar: true, focusable: true,
      resizable: true, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
      autoHideMenuBar: true, backgroundColor: '#100e2c',
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
    entry.win = win;
    win.setMenu?.(null);
    win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    // Only this panel's own page may close, pin, resize it or open a link from it.
    const own = event => panels.get(entry.id) === entry && alive(entry) && event?.sender === win.webContents;
    win.webContents.ipc.on('panel:close', event => { if (own(event)) drop(entry); });
    win.webContents.ipc.on('panel:pin', (event, on) => {
      if (!own(event) || typeof on !== 'boolean') return;
      entry.pinned = on;
      if (on) { timers.clearTimeout(entry.onTopTimer); win.setAlwaysOnTop(true, 'floating'); } else raise(entry);
      push(entry);
    });
    win.webContents.ipc.on('panel:fit', (event, height) => {
      if (!own(event) || !Number.isFinite(height) || height <= 0) return;
      const bounds = win.getBounds();
      const next = fitHeight(bounds, height, screen.getDisplayMatching(bounds).workArea);
      if (['x', 'y', 'width', 'height'].some(k => next[k] !== bounds[k])) win.setBounds(next);
    });
    win.webContents.ipc.handle('panel:link', (event, url) => own(event) ? openLink(url) : { ok: false, error: 'Not this panel.' });
    win.on('closed', () => { if (panels.get(entry.id) === entry) { panels.delete(entry.id); timers.clearTimeout(entry.onTopTimer); } });
    raise(entry);
    entry.loading = Promise.resolve(win.loadURL(page)).then(() => {
      if (!alive(entry) || panels.get(entry.id) !== entry) return;
      entry.ready = true;
      push(entry);
      if (!paused) win.showInactive(); // never takes focus from what the user is typing in
    }, error => { drop(entry); throw error; });
  }

  function open({ id, title, size, place, blocks, rejected }) {
    if (paused) throw Error('Panels are hidden while a fullscreen app or Gaming mode is on.');
    if (!blocks.length) throw Error(`Nothing to show: ${rejected.map(r => `block ${r.block}: ${r.reason}`).join('; ') || 'no blocks'}.`);
    const width = SIZES[size];
    let entry = panels.get(id);
    if (alive(entry)) {
      Object.assign(entry, { title, blocks });
      const bounds = entry.win.getBounds();
      if (bounds.width !== width) entry.win.setBounds({ ...bounds, width });
      push(entry); if (entry.ready) entry.win.showInactive(); raise(entry);
    } else {
      if (entry) panels.delete(id);
      if (panels.size >= limit) {
        const oldest = [...panels.values()].filter(e => !e.pinned).sort((a, b) => a.seq - b.seq)[0];
        if (!oldest) throw Error(`${limit} pinned panels are open; ask the user to close one first.`);
        drop(oldest);
      }
      const workArea = display().workArea;
      const taken = [...panels.values()].filter(alive).map(e => e.win.getBounds());
      const bounds = placePanel({ width, place, workArea, foreground: place === 'beside-window' ? foreground() : null, taken });
      entry = { id, title, blocks, pinned: false, ready: false, seq: ++seq, loading: null };
      panels.set(id, entry);
      create(entry, bounds);
    }
    return entry.loading.then(() => ({ id, shown: blocks.map(b => b.type), rejected, open: panels.size }));
  }

  function update({ id, blocks, rejected }) {
    const entry = panels.get(id);
    if (!alive(entry)) throw Error(`No open panel "${id}". Use open first.`);
    const room = Math.max(0, LIMITS.blocks - entry.blocks.length);
    const extra = blocks.slice(room).map((b, i) => ({ block: room + i, reason: `the panel is full (${LIMITS.blocks} blocks)` }));
    const added = blocks.slice(0, room);
    entry.blocks = [...entry.blocks, ...added];
    push(entry);
    return { id, shown: added.map(b => b.type), rejected: [...rejected, ...extra], open: panels.size };
  }

  function close(id) {
    const targets = id ? [panels.get(id)].filter(Boolean) : [...panels.values()];
    if (id && !targets.length) throw Error(`No open panel "${id}".`);
    targets.forEach(drop);
    return { closed: targets.length, open: panels.size };
  }

  return {
    async run(args) {
      const v = validatePanel(args);
      if (v.operation === 'list') return { panels: [...panels.values()].filter(alive).map(e => ({ id: e.id, title: e.title, blocks: e.blocks.length, pinned: e.pinned })) };
      if (v.operation === 'close') return close(v.id);
      return v.operation === 'update' ? update(v) : open(v);
    },
    // Fullscreen apps and Gaming mode hide her panels; they come back as they were.
    setPaused(on) {
      if (paused === Boolean(on)) return;
      paused = Boolean(on);
      for (const e of panels.values()) if (alive(e) && e.ready) paused ? e.win.hide() : e.win.showInactive();
    },
    clear() { [...panels.values()].forEach(drop); },
    get size() { return panels.size; },
    windows() { return [...panels.values()].filter(alive).map(e => e.win); },
  };
}

module.exports = { createPanelManager, MAX_OPEN };
