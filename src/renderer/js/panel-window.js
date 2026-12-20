// A panel's page. Content is validated data from the main process (panel-schema.js); every string reaches the page
// through textContent or renderRichText (DOM nodes only), never as markup.
import { renderRichText } from './rich-text.js';

const panel = document.getElementById('panel');
const title = document.getElementById('title');
const content = document.getElementById('content');
const pin = document.getElementById('pin');
let pinned = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) { node.textContent = String(text); node.dir = 'auto'; }
  return node;
}

function textBlock(block) {
  const node = el('div', 'panel-text');
  node.dir = 'auto';
  renderRichText(node, block.text ?? '', { onLink: url => window.panelHost.openLink(url) });
  return node;
}

function stepsBlock(block) {
  const list = el('ol', 'panel-steps');
  (Array.isArray(block.items) ? block.items : []).forEach((item, i) => {
    const row = el('li');
    row.append(el('span', 'panel-steps__n', i + 1), el('span', 'panel-steps__text', item));
    list.append(row);
  });
  return list;
}

function tableBlock(block) {
  const columns = Array.isArray(block.columns) ? block.columns : [];
  const wrap = el('div', 'panel-table-wrap');
  const table = el('table', 'panel-table');
  const head = el('tr');
  for (const c of columns) head.append(el('th', '', c));
  table.append(el('thead'));
  table.tHead.append(head);
  const body = el('tbody');
  for (const cells of Array.isArray(block.rows) ? block.rows : []) {
    const row = el('tr');
    columns.forEach((_, i) => row.append(el('td', '', Array.isArray(cells) ? cells[i] ?? '' : '')));
    body.append(row);
  }
  table.append(body);
  wrap.append(table);
  return wrap;
}

const BUILDERS = { text: textBlock, steps: stepsBlock, table: tableBlock };

// The window grows with its content (main clamps it to the work area); the body scrolls beyond that.
// Measured from the content's natural height, not the window's, so a panel that is scrolling can still grow.
const bar = document.querySelector('.panel__bar');
function fit() { window.panelHost.fit(Math.ceil(bar.getBoundingClientRect().height + content.scrollHeight)); }

function draw(data) {
  title.textContent = typeof data?.title === 'string' && data.title ? data.title : 'Stella';
  document.title = `Stella — ${title.textContent}`;
  pinned = data?.pinned === true;
  pin.setAttribute('aria-pressed', String(pinned));
  pin.setAttribute('aria-label', pinned ? 'Unpin panel' : 'Pin panel');
  const blocks = (Array.isArray(data?.blocks) ? data.blocks : []).map(b => BUILDERS[b?.type]?.(b)).filter(Boolean);
  blocks.forEach(b => b.classList.add('panel-block'));
  content.replaceChildren(...blocks);
  requestAnimationFrame(fit);
}

document.getElementById('close').addEventListener('click', () => window.panelHost.close());
pin.addEventListener('click', () => window.panelHost.pin(!pinned));
document.addEventListener('keydown', event => { if (event.key === 'Escape') window.panelHost.close(); });
window.panelHost.onContent(draw);
