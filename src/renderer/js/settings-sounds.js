// The control room's own little sound player: the same voice.js palette as Stella (and the same
// custom sound files), kept to her volume and mute. Its cues are her quietest ones.
import { Voice } from './voice.js';

export function roomSounds(voice = new Voice()) {
  return {
    configure(config = {}) { voice.configure({ muted: config.muted === true, volume: config.volume }); },
    play(cue) { voice.play(cue); },
    load(list) { if (list?.length) voice.loadCustom(list); },
  };
}
