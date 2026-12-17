'use strict';
// Run with npm run test:panels. Opens real panel windows on every display with the real manager and page, checks what
// they show, where they sit and that they are protected from capture, and prints the memory each panel costs.
const { app, BrowserWindow, protocol, net, screen } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { createPanelManager } = require('../src/main/panel-manager');

const ROOT = path.resolve(__dirname, '..');
protocol.registerSchemesAsPrivileged([{ scheme: 'stella', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const limit = setTimeout(() => { console.error('Panels smoke test timed out'); app.exit(1); }, 60000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const unused = { text: '', items: [], columns: [], rows: [] };
const mb = kb => Math.round(kb / 1024);
// Working set in KB, split into panel renderers (one per window) and everything else (browser, GPU, utilities).
const memory = (pids = []) => app.getAppMetrics().reduce((sum, m) => {
  const kb = m.memory?.workingSetSize || 0;
  if (pids.includes(m.pid)) { sum.panels += kb; sum.private += m.memory?.privateBytes || 0; } else sum.shared += kb;
  return sum;
}, { panels: 0, private: 0, shared: 0 });
const inside = (b, a) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

async function until(check, what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await wait(50); }
  throw Error(`Timed out waiting for ${what}`);
}

app.whenReady().then(async () => {
  protocol.handle('stella', request => {
    const url = new URL(request.url);
    const target = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
    if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(target).toString());
  });
  // A plain window keeps the app alive between panels, as her overlay does.
  const keeper = new BrowserWindow({ show: false });
  const displays = screen.getAllDisplays();
  console.log(`Displays: ${displays.map(d => `${d.id} ${d.workArea.width}x${d.workArea.height} @${d.scaleFactor}x`).join(', ')}`);
  const links = [];
  const baseline = memory();

  for (const display of displays) {
    const panels = createPanelManager({ BrowserWindow, screen, display: () => display, openLink: async url => { links.push(url); return { ok: true }; } });
    const long = Array.from({ length: 22 }, (_, i) => `- Point ${i + 1}: gravity bends light near the horizon`).join('\n');
    const opened = await panels.run({ operation: 'open', id: 'smoke', title: 'Black holes', size: 'medium', place: 'beside-stella', blocks: [
      { ...unused, type: 'text', text: 'A **black hole** is where gravity wins. Read more at https://example.com/holes' },
      { ...unused, type: 'steps', items: ['A star runs out of fuel', 'Its core collapses', 'Nothing escapes the horizon'] },
      { ...unused, type: 'table', columns: ['Kind', 'Mass'], rows: [['Stellar', '5–100 suns'], ['Supermassive', 'millions of suns']] },
      { ...unused, type: 'image' },
    ] });
    assert.deepEqual(opened.shown, ['text', 'steps', 'table']);
    assert.equal(opened.rejected.length, 1);
    const [win] = panels.windows();
    await until(() => win.isVisible(), 'the panel to show');
    assert.equal(win.isFocused(), false, 'a panel never takes focus when it opens');
    assert.equal(win.isContentProtected(), true, 'panels are excluded from captures');
    const page = await until(async () => (await win.webContents.executeJavaScript('document.getElementById("content").children.length')) === 3, 'the blocks to render')
      .then(() => win.webContents.executeJavaScript(`({ title: document.getElementById('title').textContent,
        text: document.getElementById('content').innerText, links: [...document.querySelectorAll('a')].map(a => a.getAttribute('href')),
        scripts: document.querySelectorAll('script').length })`));
    assert.equal(page.title, 'Black holes');
    assert.match(page.text, /black hole is where gravity wins/);
    assert.match(page.text, /Its core collapses/);
    assert.match(page.text, /Supermassive/);
    assert.deepEqual(page.links, ['https://example.com/holes']);
    assert.equal(page.scripts, 1, 'model text never adds scripts');
    await until(() => win.getBounds().height !== 240, 'the panel to fit its content');
    const short = win.getBounds();
    assert.ok(inside(short, display.workArea), `panel ${JSON.stringify(short)} inside ${JSON.stringify(display.workArea)}`);

    // A link click goes to the manager's opener, never navigates the panel.
    await win.webContents.executeJavaScript('document.querySelector("a").click()');
    await until(() => links.length > 0, 'the link to reach the opener');
    assert.equal(win.webContents.getURL(), 'stella://app/src/renderer/panel.html');

    // Appending a lot of text grows it up to 80% of the work area, still inside.
    const grown = await panels.run({ operation: 'update', id: 'smoke', blocks: [{ ...unused, type: 'text', text: long }] });
    assert.deepEqual(grown.shown, ['text'], JSON.stringify(grown.rejected));
    await until(() => win.getBounds().height > short.height, 'the panel to grow');
    await wait(200);
    const tall = win.getBounds();
    assert.ok(tall.height <= Math.floor(display.workArea.height * 0.8) && inside(tall, display.workArea), `tall panel ${JSON.stringify(tall)}`);

    // Four panels, then a fifth replaces the oldest; memory is measured with four open.
    for (const id of ['b', 'c', 'd']) await panels.run({ operation: 'open', id, title: id, size: 'small', place: 'center', blocks: [{ ...unused, type: 'text', text: id }] });
    await wait(500);
    const four = memory(panels.windows().map(w => w.webContents.getOSProcessId()));
    await panels.run({ operation: 'open', id: 'e', title: 'e', size: 'small', place: 'center', blocks: [{ ...unused, type: 'text', text: 'e' }] });
    assert.deepEqual((await panels.run({ operation: 'list' })).panels.map(p => p.id), ['b', 'c', 'd', 'e']);
    assert.ok(win.isDestroyed(), 'the oldest panel was closed');
    panels.setPaused(true);
    assert.ok(panels.windows().every(w => !w.isVisible()), 'paused panels are hidden');
    panels.setPaused(false);
    await until(() => panels.windows().every(w => w.isVisible()), 'panels to come back');
    panels.clear();
    await wait(800);
    console.log(`Display ${display.id}: panel at ${JSON.stringify(short)}, grew to ${tall.height}px; ` +
      `4 panel renderers ≈ ${mb(four.panels)} MB working set, ${mb(four.private)} MB private (${mb(four.private / 4)} MB private each); shared processes ${mb(baseline.shared)} → ${mb(four.shared)} MB with panels → ${mb(memory().shared)} MB after closing`);
  }
  keeper.destroy();
  clearTimeout(limit);
  console.log('PASS: panels open, render, fit, cap, pause and close on every display');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
