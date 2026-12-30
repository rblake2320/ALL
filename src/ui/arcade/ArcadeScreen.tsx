/** Arcade Fight (docs/ARCADE_FIGHT.md): choose the fighters, then fight. Nothing here is saved or sent anywhere. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Level } from '../../arcade/ai';
import { LEVELS } from '../../arcade/ai';
import type { BodyId } from '../../shared/cast';
import { t } from '../../i18n';
import { useGame, useHotkey, useInitialFocus } from '../hooks';
import { Icon } from '../icons';
import { Button } from '../common/Button';
import { Portrait } from '../common/Portrait';
import { Segmented } from '../common/Segmented';
import { Kbd } from '../common/Kbd';
import { cx } from '../common/cx';
import { useEconomy } from '../store/useEconomy';
import { CazBodyPicker } from '../shell/screens/caz/CazBodyPicker';
import { useOwnBodies } from '../shell/screens/caz/OwnCharactersPanel';
import { CONTROL_ROWS } from './controls';
import { connectedPads, PAD_LABELS, padStyle } from './gamepad';
import { bodyFighter, fighterBodies, homeFighters, surpriseFighter, tellApart, type FighterChoice } from './fighters';
import { rivalPoints } from '../../arcade/progress';
import type { StatPoints } from '../../arcade/powers';
import { PowerPanel } from './PowerPanel';
import { FightView } from './FightView';
import './arcade.css';

export interface Card {
  me: FighterChoice;
  foe: FighterChoice;
  level: Level;
  seed: number;
  stats: readonly [StatPoints, StatPoints];
}

/** The last choices of this session, so "Change fighters" and a second visit start from them. */
const last: { me: FighterChoice | null; foe: FighterChoice | null; level: Level } = { me: null, foe: null, level: 'easy' };

const seedNow = (): number => Math.floor(Math.random() * 0xffffffff);

export function ControlsHelp() {
  const pads = connectedPads();
  const labels = pads.length > 0 ? PAD_LABELS[padStyle(pads[0].id)] : null;
  return (
    <ul class="ar-keys">
      {CONTROL_ROWS.map((r) => (
        <li key={r.id}>
          {labels ? <kbd class="ui-kbd">{labels[r.id]}</kbd> : <Kbd keys={[...r.keys]} />}
          <span>{t(`arcade.key.${r.id}`)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ArcadeScreen() {
  const game = useGame();
  const economy = useEconomy();
  const own = useOwnBodies();
  const root = useRef<HTMLDivElement>(null);
  const allowed = game.arcadeAllowed;
  const bodies = fighterBodies(own, economy);
  const home = homeFighters(game, economy);
  const [me, setMe] = useState<FighterChoice>(() => last.me ?? home[0] ?? bodyFighter('classic'));
  /** null = surprise me */
  const [foe, setFoe] = useState<FighterChoice | null>(() => last.foe);
  const [level, setLevel] = useState<Level>(last.level);
  const [side, setSide] = useState<'me' | 'foe'>('me');
  const [card, setCard] = useState<Card | null>(null);
  useInitialFocus(root, '[data-testid="arcade-start"]');

  const leave = () => game.goto('modes');
  useEffect(() => {
    if (!allowed) leave();
  }, [allowed]);
  useHotkey('Escape', leave, { enabled: card === null && game.dialog === null });
  if (!allowed) return null;

  // a body that is no longer on this device or no longer owned cannot enter the ring
  const usable = (f: FighterChoice | null): f is FighterChoice => f !== null && (f.id.startsWith('body:') ? bodies.includes(f.id.slice(5) as BodyId) : home.some((h) => h.id === f.id));
  const mine = usable(me) ? me : bodyFighter('classic');
  const theirs = usable(foe) ? foe : null;

  const progress = game.arcadeProgress;
  const power = progress.power ?? mine.power;
  // read at the moment a fight begins: a rematch uses points spent since
  const deal = (a: FighterChoice, b: FighterChoice): Card => ({ me: a, foe: b, level, seed: seedNow(), stats: [game.arcadeProgress.points, rivalPoints(game.arcadeProgress, level)] });

  const start = () => {
    last.me = mine;
    last.foe = theirs;
    last.level = level;
    const rival = theirs ?? surpriseFighter(bodies, mine.id, Math.random());
    setCard(deal({ ...mine, power }, tellApart(mine, rival)));
  };

  if (card) {
    return <FightView key={card.seed} card={card} onRematch={() => setCard(deal(card.me, card.foe))} onChange={() => setCard(null)} onLeave={leave} />;
  }

  const editing = side === 'me' ? mine : theirs;
  const choose = (f: FighterChoice | null) => (side === 'me' ? f && setMe(f) : setFoe(f));
  const bodyValue = (editing?.id.startsWith('body:') ? editing.id.slice(5) : '') as BodyId;
  const corner = (which: 'me' | 'foe', f: FighterChoice | null) => (
    <button type="button" class={cx('ar-corner', `ar-corner--${which}`, side === which && 'is-on')} aria-pressed={side === which ? 'true' : 'false'} onClick={() => setSide(which)} data-testid={`arcade-${which}`}>
      <span class="ar-corner__pic">{f ? <Portrait appearance={f.appearance} size="5.5rem" ring={null} /> : <Icon name="question" size="2.75rem" />}</span>
      <span class="ar-corner__who">{t(which === 'me' ? 'arcade.you' : 'arcade.computer')}</span>
      <span class="ar-corner__name">{f ? f.name : t('arcade.surprise')}</span>
      {f ? <span class="ar-corner__power">{t(`build.power.${which === 'me' ? power : f.power}`)}</span> : null}
    </button>
  );

  return (
    <div class="sh-screen sh-newgame ar-select ui-interactive" ref={root} data-testid="arcade-select">
      <div class="sh-newgame__sheet">
        <header class="sh-newgame__head">
          <h1 class="sh-title">{t('arcade.title')}</h1>
          <p class="sh-subtitle">{t('arcade.subtitle')}</p>
        </header>
        <div class="ar-versus">
          {corner('me', mine)}
          <span class="ar-versus__vs" aria-hidden="true">
            {t('arcade.vs')}
          </span>
          {corner('foe', theirs)}
        </div>

        <section class="ar-pick" aria-labelledby="ar-pick-label">
          <h2 class="ar-pick__label" id="ar-pick-label">
            {t(side === 'me' ? 'arcade.pickMe' : 'arcade.pickFoe')}
          </h2>
          {side === 'foe' || home.length > 0 ? (
            <div class="ar-chips">
              {side === 'foe' ? (
                <button type="button" class="ar-chip" aria-pressed={theirs === null ? 'true' : 'false'} onClick={() => choose(null)} data-testid="arcade-surprise">
                  <Icon name="dice" size="1.25rem" />
                  <span>{t('arcade.surprise')}</span>
                </button>
              ) : null}
              {home.map((f) => (
                <button type="button" key={f.id} class="ar-chip" aria-pressed={editing?.id === f.id ? 'true' : 'false'} onClick={() => choose(f)} data-fighter={f.id}>
                  <Portrait appearance={f.appearance} size="2rem" ring={null} />
                  <span class="ar-chip__name">{f.name}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div class="ar-pick__bodies">
            <CazBodyPicker value={bodyValue} onChange={(b) => choose(bodyFighter(b))} labelledBy="ar-pick-label" economy={economy} />
          </div>
        </section>

        <PowerPanel power={power} />

        <section class="sh-difficulty" aria-labelledby="ar-level-label">
          <div class="sh-difficulty__row">
            <h2 class="sh-difficulty__label" id="ar-level-label">
              {t('arcade.level')}
            </h2>
            <Segmented value={level} onChange={setLevel} labelledBy="ar-level-label" options={LEVELS.map((l) => ({ value: l, label: t(`arcade.level.${l}`) }))} />
          </div>
        </section>
        <details class="ar-help">
          <summary>{t('arcade.controls')}</summary>
          <ControlsHelp />
          <p class="ar-help__tip">{t('arcade.tips')}</p>
        </details>

        <footer class="sh-newgame__foot">
          <Button variant="ghost" icon="chevronLeft" onClick={leave} hotkey="Escape">
            {t('arcade.back')}
          </Button>
          <Button variant="primary" size="lg" iconRight="chevronRight" onClick={start} data-testid="arcade-start">
            {t('arcade.fight')}
          </Button>
        </footer>
      </div>
    </div>
  );
}
