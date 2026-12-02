'use strict';

// Turns a foreground app (and, for browsers, its window title) into a coarse activity.
// The title is only inspected here to pick a category; it is never returned or logged.

const APPS = [
  ['coding', ['code', 'code - insiders', 'cursor', 'devenv', 'idea64', 'idea', 'pycharm64', 'pycharm',
    'webstorm64', 'webstorm', 'clion64', 'rider64', 'goland64', 'sublime_text', 'windsurf']],
  ['music', ['spotify', 'itunes', 'musicbee', 'foobar2000', 'tidal', 'deezer']],
  ['chat', ['discord', 'telegram', 'whatsapp', 'slack', 'signal', 'teams', 'ms-teams']],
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

module.exports = { activityCategory };
