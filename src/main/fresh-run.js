'use strict';

// Every launch begins fresh: she is out and awake (not put away) and active (not in game mode).
// Both still work while she runs; they just never carry over a restart.
function freshRun(saved) {
  return { ...saved, gamingMode: false, visible: true };
}

module.exports = { freshRun };
