/** Which of the game's sounds each fight event plays. */
import type { AudioAPI } from '../../audio/contracts';
import type { FightEvent } from '../../arcade/engine';
import type { SfxId } from '../../shared/audioIds';
import { isPowerSlot, type FightPower } from '../../arcade/powers';

const POWER_SOUND: Readonly<Record<FightPower, SfxId>> = { pestilence: 'hug', bone: 'chessClack', bog: 'limbDrop', fungal: 'hug', graveCall: 'fail', voltage: 'zap' };

export function playFightSounds(audio: AudioAPI, events: readonly FightEvent[], pitch: readonly [number, number]): void {
  for (const e of events) {
    const pan = 'x' in e ? Math.max(-0.7, Math.min(0.7, e.x / 4500)) : 0;
    const spatial = { pan, gain: 1 };
    switch (e.type) {
      case 'hit':
        audio.sfx('slap', { spatial, pitch: e.heavy ? 0.65 : 1.05 + 0.05 * Math.min(5, e.combo), volume: e.heavy ? 1 : 0.75 });
        if (e.heavy) audio.sfx('limbDrop', { spatial, pitch: 0.8 });
        if (e.move === 'super') audio.sfx('zap', { spatial });
        if (e.heavy) audio.voice(e.side === 0 ? 2 : 1, pitch[e.side === 0 ? 1 : 0], 'surprised', 320, spatial);
        break;
      case 'block':
        audio.sfx('chessClack', { spatial, pitch: 0.7 });
        break;
      case 'throw':
        audio.sfx('hug', { spatial, pitch: 0.8 });
        audio.voice(e.side === 0 ? 2 : 1, pitch[e.side === 0 ? 1 : 0], 'scream', 500, spatial);
        break;
      case 'throwBreak':
        audio.sfx('slap', { spatial, pitch: 1.4, volume: 0.5 });
        break;
      case 'fall':
        audio.sfx('limbDrop', { spatial, pitch: 0.6 });
        break;
      case 'power':
        audio.sfx(POWER_SOUND[e.power], { spatial, pitch: e.move === 'super' ? 0.7 : 1.15 });
        break;
      case 'clash':
        audio.sfx('zap', { spatial, pitch: 1.3 });
        break;
      case 'rally':
        audio.sfx('promotion', { spatial, pitch: 0.6 });
        audio.voice(e.side + 1, pitch[e.side], 'angry', 600, spatial);
        break;
      case 'drop':
        audio.sfx('notify', { spatial, pitch: 1.2, volume: 0.6 });
        break;
      case 'pickup':
        audio.sfx('promotion', { spatial, pitch: 1.4, volume: 0.6 });
        break;
      case 'jump':
      case 'land':
        audio.sfx('footstep', { spatial, volume: 0.7 });
        break;
      case 'swing':
        if (isPowerSlot(e.move)) audio.voice(e.side + 1, pitch[e.side], 'angry', 420);
        break;
      case 'fight':
        audio.sfx('doorbell', { pitch: 1.3 });
        break;
      case 'roundEnd':
        audio.sfx(e.ending === 'ko' ? 'cheer' : 'notify');
        break;
      case 'matchEnd':
        audio.sfx(e.winner === 0 ? 'promotion' : e.winner === 1 ? 'fail' : 'notify');
        break;
      default:
        break;
    }
  }
}
