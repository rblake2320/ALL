/** Arcade Fight (docs/ARCADE_FIGHT.md): choose the fighters, then fight. Nothing here is saved or sent anywhere. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Level } from '../../arcade/ai';
import { LEVELS } from '../../arcade/ai';
import { BOSS_IDS, BOSSES, bossOpen, type BossId } from '../../arcade/bosses';
import { abilitiesAt, type Kit } from '../../arcade/kit';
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
import { bodyFighter, bossFighter, fighterBodies, homeFighters, surpriseFighter, tellApart, type FighterChoice } from './fighters';
import { canChooseSignature, levelOf, rivalAbilities, rivalPoints } from '../../arcade/progress';
import type { StatPoints } from '../../arcade/powers';
import { ClassPanel, PowerPanel, SignaturePanel } from './PowerPanel';
import { castName } from '../common/castArt';
import { FightView } from './FightView';
import './arcade.css';

export interface Card {
  me: FighterChoice;
  foe: FighterChoice;
  level: Level;
  seed: number;
  stats: readonly [StatPoints, StatPoints];
  kits: readonly [Kit, Kit];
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

/** The bosses in order. One that is still closed says who has to be beaten first. */
function BossRow({ value, beaten, onChange }: { value: BossId | undefined; beaten: readonly BossId[]; onChange: (b: BossId) => void }) {
  return (
    <>
      <h3 class="ar-pick__label" id="ar-boss-label">
        {t('arcade.bosses')}
      </h3>
      <div class="ar-chips" role="group" aria-labelledby="ar-boss-label">
        {BOSS_IDS.map((b, i) => {
          const open = bossOpen(b, beaten);
          return (
            <button type="button" key={b} class="ar-chip ar-boss" aria-pressed={value === b ? 'true' : 'false'} disabled={!open} onClick={() => onChange(b)} data-boss={b}>
              <Portrait appearance={bossFighter(b).appearance} size="2rem" ring={null} />
              <span class="ar-chip__name">
                {castName(b)}
                <small>{open ? t(beaten.includes(b) ? 'arcade.boss.beaten' : 'arcade.boss.open') : t('arcade.boss.closed', { name: castName(BOSS_IDS[i - 1]) })}</small>
              </span>
            </button>
          );
        })}
      </div>
    </>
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
  const usable = (f: FighterChoice | null): f is FighterChoice => f !== null && (f.boss ? bossOpen(f.boss, game.arcadeProgress.bosses) : f.id.startsWith('body:') ? bodies.includes(f.id.slice(5) as BodyId) : home.some((h) => h.id === f.id));
  const mine = usable(me) ? me : bodyFighter('classic');
  const theirs = usable(foe) ? foe : null;

  const progress = game.arcadeProgress;
  const power = progress.power ?? mine.power;
  const cls = progress.cls ?? mine.cls;
  const signature = (canChooseSignature(mine.body) ? progress.signatures[mine.body] : undefined) ?? mine.signature;
  // read at the moment a fight begins: a rematch uses points spent since
  const deal = (a: FighterChoice, b: FighterChoice): Card => {
    const p = game.arcadeProgress;
    return {
      me: a, foe: b, level: b.boss ? BOSSES[b.boss].level : level, seed: seedNow(),
      stats: [p.points, rivalPoints(p, level)],
      kits: [{ cls: a.cls, open: abilitiesAt(levelOf(p.xp).level), signature: a.signature }, { cls: b.cls, open: rivalAbilities(p, level), signature: b.signature }],
    };
  };

  const start = () => {
    last.me = mine;
    last.foe = theirs;
    last.level = level;
    const rival = theirs ?? surpriseFighter(bodies, mine.id, Math.random());
    setCard(deal({ ...mine, power, cls, signature }, tellApart(mine, rival)));
  };

  if (card) {
    return <FightView key={card.seed} card={card} onRematch={() => setCard(deal(card.me, card.foe))} onChange={() => setCard(null)} onLeave={leave} />;
  }

  const editing = side === 'me' ? mine : theirs;
  const choose = (f: FighterChoice | null) => (side === 'me' ? f && setMe(f) : setFoe(f));
  const bodyValue = (editing?.id.startsWith('body:') ? editing.id.slice(5) : '') as BodyId;
  const boss = theirs?.boss;
  const corner = (which: 'me' | 'foe', f: FighterChoice | null) => (
    <button type="button" class={cx('ar-corner', `ar-corner--${which}`, side === which && 'is-on')} aria-pressed={side === which ? 'true' : 'false'} onClick={() => setSide(which)} data-testid={`arcade-${which}`}>
      <span class="ar-corner__pic">{f ? <Portrait appearance={f.appearance} size="5.5rem" ring={null} /> : <Icon name="question" size="2.75rem" />}</span>
      <span class="ar-corner__who">{t(which === 'me' ? 'arcade.you' : 'arcade.computer')}</span>
      <span class="ar-corner__name">{f ? f.name : t('arcade.surprise')}</span>
      {f ? <span class="ar-corner__power">{t(`build.power.${which === 'me' ? power : f.power}`)} · {f.boss ? t('arcade.boss') : t(`build.role.${which === 'me' ? cls : f.cls}`)}</span> : null}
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
          {side === 'foe' ? <BossRow value={boss} beaten={progress.bosses} onChange={(b) => choose(bossFighter(b))} /> : null}
          <div class="ar-pick__bodies">
            <CazBodyPicker value={bodyValue} onChange={(b) => choose(bodyFighter(b))} labelledBy="ar-pick-label" economy={economy} beasts />
          </div>
        </section>

        <SignaturePanel body={mine.body} name={mine.name} signature={signature} />
        <PowerPanel power={power}>
          <ClassPanel cls={cls} />
        </PowerPanel>

        <section class="sh-difficulty" aria-labelledby="ar-level-label">
          <div class="sh-difficulty__row">
            <h2 class="sh-difficulty__label" id="ar-level-label">
              {t('arcade.level')}
            </h2>
            {boss ? (
              <p class="ar-help__tip" data-testid="arcade-boss-level">{t('arcade.boss.level')}</p>
            ) : (
              <Segmented value={level} onChange={setLevel} labelledBy="ar-level-label" options={LEVELS.map((l) => ({ value: l, label: t(`arcade.level.${l}`) }))} />
            )}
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
