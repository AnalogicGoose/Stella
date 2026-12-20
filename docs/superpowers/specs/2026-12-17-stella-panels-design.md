# Stella panels — phase 1 (text panels)

Date: 2026-12-17. Source: the owner's research doc "Stella on-screen windows: research and integration plan"
(Claude Duet, 2026-12-16), read against `development` at 795801c. The owner chose to stay on Electron
(no Rust or Tauri rewrite) and asked to start phase 1.

## Goal

Stella can open free-standing windows ("panels") that show text, numbered steps and tables, so an
explanation is not limited to speech or to cards pinned over another app's window. Phase 1 is the
skeleton the later phases (images, diagrams, math, code, buttons) build on.

## Scope

In:

- One Codex tool, `stella_panel`, with operations `open`, `update`, `close`, `list`.
- Block kinds `text` (her rich-text subset, https links open in the preferred browser), `steps`, `table`.
- A panel manager in the main process: create on demand, place, cap, destroy on close, hide while a
  fullscreen app or Gaming mode is on.
- A sandboxed panel window in her Orbit look with a drag bar, pin and close; Esc closes.
- Her instructions stop saying she cannot show anything outside an app; they tell her when to use a panel.

Out (later phases): images, diagrams, math, code highlighting, buttons that come back as chat, voice
commands for panels, her body reacting to a panel, remembered positions per size, idle auto-close,
control-room settings, a hotkey to focus the newest panel.

## Decisions

- **No `requestEvidence` on `stella_panel`.** The research doc proposed it, but `actionRequest()` rejects
  requests that start with "explain", "how", "what" and similar — exactly the requests panels are for.
  Panels only display text, like `stella_draw`, which is not gated either. Tool results remain
  evidence, not instructions (existing rule in her instructions).
- **Content protection on by default** (`setContentProtection(true)`), matching the guide layer, so her
  panels never appear in the screenshots Codex reads. A setting comes in phase 4.
- **Opaque frameless window**, like the control room (a transparent window flickered its cursor).
- **One bad block never stops the rest.** Each block is validated on its own; failures are reported back
  to Codex with a reason and the panel shows the blocks that passed. A panel with no valid block is not
  opened.
- **Placement** (Stella's exact body position is only known to her renderer):
  `beside-stella` = top-right area of her display's work area; `beside-window` = next to the foreground
  window on the side with more room; `center` = centre of her display. New panels cascade so they do
  not stack exactly. Every placement is clamped to the work area. The user can drag a panel anywhere.
- **Height follows content**: the page reports its content height and the manager resizes the window,
  capped at 80% of the work area (the body scrolls beyond that).
- **Cap of 4 open panels.** Opening a fifth closes the oldest unpinned one; if all four are pinned the
  open fails with a reason.
- **Always on top** at the `floating` level for the first minute or while pinned, then a normal window.

## Tool

`stella_panel` (every field required, `""`/`[]` mean none, as for her other tools):

| Field | Values |
|---|---|
| `operation` | `open` (new, or replace the panel with this id), `update` (append blocks), `close` (`id`, or `""` for all), `list` |
| `id` | her short name for the panel, 1–40 characters |
| `title` | up to 60 characters |
| `size` | `small` 360 px, `medium` 480 px, `large` 720 px wide |
| `place` | `beside-stella`, `beside-window`, `center` |
| `blocks` | up to 12 of `{ type, text, items, columns, rows }` |

Limits: text 1,500 characters; steps 10 items of 120; table 6 columns, 12 rows, 60 characters a cell.
A panel holds at most 12 blocks in total.

Returns `{ id, shown: [types], rejected: [{ block, reason }], open: n }`, or for `list`
`{ panels: [{ id, title, blocks }] }`.

## Security

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`; preload exposes only
  `onContent`, `close`, `pin`, `fit` and `openLink`.
- CSP `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'`; loaded from
  `stella://app/...`; `will-navigate` cancelled, `setWindowOpenHandler` denies everything.
- Every string reaches the DOM through `textContent` or `renderRichText` (DOM nodes only).
- IPC is per window (`webContents.ipc`) and checks the sender is that panel's own `webContents`.
- Links go through `link-open.js` (`publicUrl()` then the preferred browser).

## Testing

- `tests/panel-schema.test.js`: operations, limits, per-block rejection, control characters.
- `tests/panel-place.test.js`: each placement, clamping, cascade, two displays at 150%.
- `tests/panel-manager.test.js` with a fake `BrowserWindow`: window options, cap and eviction, update,
  close, sender checks, fit clamping, pause/resume, unpin timer.
- `tests/codex-tools.test.js` additions: tool listed only with a manager, dispatch, instructions line.
- `npm run test:panels`: opens real panels on every display, checks bounds, content protection and
  rendered text, and prints memory per panel from `app.getAppMetrics()`.
