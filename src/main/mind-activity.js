'use strict';

// Turns a foreground app (and, for browsers, its window title) into a coarse activity.
// describeActivity also derives a subject and (optionally) a title, never for sensitive windows.

const APPS = [
  ['coding', ['code', 'code - insiders', 'cursor', 'devenv', 'idea64', 'idea', 'pycharm64', 'pycharm',
    'webstorm64', 'webstorm', 'clion64', 'rider64', 'goland64', 'sublime_text', 'windsurf',
    'windowsterminal', 'wt', 'powershell', 'pwsh', 'cmd', 'conhost']],
  ['music', ['spotify', 'itunes', 'musicbee', 'foobar2000', 'tidal', 'deezer']],
  ['chat', ['discord', 'telegram', 'whatsapp', 'slack', 'signal', 'teams', 'ms-teams', 'chatgpt', 'claude']],
  ['gaming', ['steam', 'steamwebhelper', 'epicgameslauncher', 'battle.net', 'riotclientservices', 'valorant',
    'leagueclient', 'minecraft', 'gog galaxy', 'galaxyclient', 'eadesktop', 'ubisoftconnect', 'upc']],
];
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'opera_gx', 'vivaldi', 'arc', 'iexplore']);
const VIDEO_TITLE = /\b(?:youtube|netflix|crunchyroll|twitch|disney\+?|prime video|hulu|vimeo)\b/i;
const BY_APP = new Map(APPS.flatMap(([category, names]) => names.map(name => [name, category])));

function activityCategory(app, title) {
  const name = String(app ?? '').trim().toLowerCase().replace(/\.exe$/, '');
  if (!name) return 'other';
  if (BY_APP.has(name)) return BY_APP.get(name);
  if (BROWSERS.has(name)) return VIDEO_TITLE.test(String(title ?? '')) ? 'video' : 'browsing';
  return 'other';
}


const SEP = /\s+[-\u2013\u2014]\s+/;
const APP_SUFFIX = /\s+[-\u2013\u2014]\s+(?:Visual Studio Code(?: - Insiders)?|Cursor|Windsurf|Mozilla Firefox|Google Chrome|Microsoft Edge|Brave|Opera(?: GX)?|Vivaldi|Arc)\s*$/i;
const VIDEO_SITES = /\b(?:crunchyroll|youtube|netflix|twitch)\b/i;
const PASSWORD_APPS = /^(?:1password|bitwarden|keepass.*|lastpass)$/;
// Banking, private windows and password vaults (also their web vaults in a browser tab).
const SENSITIVE_TITLE = /\b(?:inprivate|incognito|private browsing|bank|banco|paypal|revolut|bbva|santander|nubank|mercado pago|1password|bitwarden|lastpass|keepass|dashlane|proton pass)|\bwise\b/i;

const normName = app => String(app ?? '').trim().toLowerCase().replace(/\.exe$/, '');

function isSensitiveTitle(app, title) {
  if (PASSWORD_APPS.test(normName(app))) return true;
  const t = String(title ?? '');
  return SENSITIVE_TITLE.test(t);
}

// YouTube and others prefix a notification count, "(3) Lofi beats": the same subject without it.
function cleanTitle(title) {
  return String(title ?? '').replace(APP_SUFFIX, '').trim().replace(/^\(\d+\)\s*/, '');
}

function subjectFrom(name, category, title) {
  const clean = cleanTitle(title);
  const parts = clean.split(SEP).map(p => p.trim()).filter(Boolean);
  if (BY_APP.get(name) === 'coding' && category === 'coding' && !TERMINALS.has(name)) {
    if (parts.length >= 2) return parts[parts.length - 1];
  } else if (TERMINALS.has(name)) {
    // A PowerShell prompt title, "PS C:\dev\Stella>", is the folder too.
    const folder = clean.replace(/^PS\s+/i, '').replace(/>\s*$/, '');
    if (/[A-Za-z]:[\\/]|^[\\/~]/.test(folder)) {
      const last = folder.split(/[\\/]/).map(p => p.trim()).filter(Boolean).pop();
      if (last && !/\.exe$/i.test(last)) return last;
    }
  } else if (BROWSERS.has(name) && title !== clean) {
    if (VIDEO_SITES.test(clean)) {
      const show = clean.split(/\s+[-\u2013\u2014]\s+Episode\b|\s+\|\s+/i)[0].split(SEP)[0].trim();
      if (show) return show;
    } else if (parts.length >= 2) return parts[parts.length - 1];
  }
  return clean.slice(0, 80) || null;
}

const TERMINALS = new Set(['windowsterminal', 'wt', 'powershell', 'pwsh', 'cmd', 'conhost']);

// In Gaming mode (gaming: true) an app with no known category is the game he is playing.
function describeActivity(app, title, { titles = true, gaming = false } = {}) {
  const known = activityCategory(app, titles ? title : undefined);
  const category = gaming && known === 'other' ? 'gaming' : known;
  const name = normName(app);
  const appLabel = String(app ?? '').trim().replace(/\.exe$/i, '') || null;
  if (isSensitiveTitle(app, title)) return { category, subject: null, title: null };
  const hasTitle = titles && String(title ?? '').trim() !== '';
  const subject = (hasTitle ? subjectFrom(name, category, String(title).trim()) : null) || appLabel;
  return { category, subject, title: hasTitle ? String(title).trim().slice(0, 200) : null };
}

module.exports = { activityCategory, describeActivity, isSensitiveTitle };
