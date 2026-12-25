/**
 * The fight on screen: owns the canvas, the clock, the held buttons, the bars and the pause and result windows. The
 * rules live in src/arcade, the picture in src/render/arcade; this only joins them, once per displayed frame.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArcadeMatch } from '../../arcade/match';
import { BOSS_IDS } from '../../arcade/bosses';
import type { ArcadeStage } from '../../render/contracts';
import { t } from '../../i18n';
import { useGame } from '../hooks';
import { Icon } from '../icons';
import { Button } from '../common/Button';
import { IconButton } from '../common/IconButton';
import { Modal } from '../common/Modal';
import { Portrait } from '../common/Portrait';
import { Spinner } from '../common/Spinner';
import { Truncate } from '../common/Truncate';
import { castName } from '../common/castArt';
import { cx } from '../common/cx';
import { award, awardBoss, bossXp, levelOf, xpGain } from '../../arcade/progress';
import type { ItemKind } from '../../arcade/powers';
import { ViolenceSwitches } from './PowerPanel';
import { ControlsHelp, type Card } from './ArcadeScreen';
import { ARCADE_KEYS, HeldButtons, type HoldName } from './controls';
import { allPadsMask, connectedPads, PadGate, PAD_LABELS, padStyle, type PadStyle } from './gamepad';
import { hudState, sameHud, type HudState } from './hudState';
import { playFightSounds } from './sounds';

/** A body that has not arrived after this long does not hold up the fight: its stand-in fights. */
const LOAD_LIMIT_MS = 20_000;

const PAD: { button: HoldName; icon?: 'chevronLeft' | 'chevronRight' | 'chevronUp' | 'chevronDown' }[] = [
  { button: 'left', icon: 'chevronLeft' },
  { button: 'right', icon: 'chevronRight' },
  { button: 'up', icon: 'chevronUp' },
  { button: 'down', icon: 'chevronDown' },
];
const ACTIONS: HoldName[] = ['special', 'punch', 'kick', 'heavy', 'grab', 'block', 'power'];

function osReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}
function coarsePointer(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function FightView({ card, onRematch, onChange, onLeave }: { card: Card; onRematch: () => void; onChange: () => void; onLeave: () => void }) {
  const game = useGame();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const held = useRef(new HeldButtons());
  const names = [card.me.name, card.foe.name] as const;
  const gate = useRef(new PadGate());
  const [match] = useState(() => new ArcadeMatch(card.level, card.seed, !(game.settings.reduceMotion || osReducedMotion()), { powers: [card.me.power, card.foe.power], stats: card.stats, kits: card.kits, boss: card.foe.boss, drops: true }));
  const { blood, extreme } = game.arcadeProgress;
  const look = useRef({ blood, extreme });
  look.current = { blood, extreme };
  /** What this match earned, once it is over. */
  const [prize, setPrize] = useState<{ xp: number; level: number | null; next: string | null } | null>(null);
  const [found, setFound] = useState<{ text: string; at: number } | null>(null);
  const [hud, setHud] = useState<HudState>(() => hudState(match.state));
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [paused, setPaused] = useState(false);
  const [touch, setTouch] = useState(coarsePointer);
  /** Set once a controller is used in this fight, so the hint names its buttons. */
  const [padKind, setPadKind] = useState<PadStyle | null>(null);
  const [combo, setCombo] = useState<{ side: 0 | 1; n: number; at: number } | null>(null);
  const blocked = paused || game.dialog !== null || hud.done;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  useEffect(() => {
    if (blocked) held.current.clear();
  }, [blocked]);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const stage: ArcadeStage = game.createArcadeStage(el);
    stage.setFighters(card.me.appearance, card.foe.appearance);
    let looks = look.current;
    stage.setBlood(looks.blood);
    stage.setExtreme(looks.extreme);
    let paid = false;
    const size = () => {
      const r = box.getBoundingClientRect();
      stage.resize(r.width, r.height);
    };
    size();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(size) : null;
    watch?.observe(box);
    const pitch: [number, number] = [card.me.appearance.voicePitch, card.foe.appearance.voicePitch];
    let raf = 0;
    let prev = performance.now();
    const began = prev;
    let go = false;
    let shown = hudState(match.state);
    let padSeen = false;
    let wasRunning = false;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.25, Math.max(0, (now - prev) / 1000));
      prev = now;
      if (!go) {
        const s = [stage.bodyStatus(0), stage.bodyStatus(1)];
        if (!s.includes('loading') || now - began > LOAD_LIMIT_MS) {
          go = true;
          setReady(true);
          setOffline(s.some((x) => x !== 'ready'));
        }
      }
      const running = go && !blockedRef.current;
      const padHeld = allPadsMask();
      // also on the frame it goes on: the menu may have closed earlier in this same frame
      if (!running || !wasRunning) gate.current.hold(padHeld);
      wasRunning = running;
      const buttons = held.current.mask | gate.current.read(padHeld);
      if (padHeld !== 0 && !padSeen) {
        padSeen = true;
        setPadKind(padStyle(connectedPads()[0]?.id));
        setTouch(false);
      }
      // the ending keeps moving behind the result window
      const events = running || (go && match.state.phase === 'matchEnd') ? match.advance(dt, buttons) : [];
      playFightSounds(game.audio, events, pitch);
      for (const e of events) if (e.type === 'hit' && e.combo > 1) setCombo({ side: e.side, n: e.combo, at: now });
      for (const e of events) {
        if (e.type === 'pickup' && e.side === 0) setFound({ text: t(`arcade.item.${e.kind}`), at: now });
        if (e.type === 'rally') setFound({ text: t(card.foe.boss && e.side === 1 ? 'arcade.rally.boss' : `arcade.rally.${match.state.fighters[e.side].cls}`, { name: names[e.side] }), at: now });
        if (e.type === 'matchEnd' && !paid) {
          paid = true; // one match pays once
          const result = e.winner === 0 ? 'won' : e.winner === 1 ? 'lost' : 'draw';
          const was = levelOf(game.arcadeProgress.xp).level;
          const boss = card.foe.boss;
          const before = game.arcadeProgress;
          const xp = boss ? bossXp(before, boss, result) : xpGain(card.level, result);
          game.updateArcade((p) => (boss ? awardBoss(p, boss, result) : award(p, card.level, result)));
          const is = levelOf(game.arcadeProgress.xp).level;
          const beaten = game.arcadeProgress.bosses.length;
          setPrize({ xp, level: is > was ? is : null, next: beaten > before.bosses.length ? (beaten < BOSS_IDS.length ? t('arcade.boss.next', { name: castName(BOSS_IDS[beaten]) }) : t('arcade.boss.all')) : null });
        }
      }
      if (looks.blood !== look.current.blood) stage.setBlood(look.current.blood);
      if (looks.extreme !== look.current.extreme) stage.setExtreme(look.current.extreme);
      looks = look.current;
      stage.frame({ state: match.state, before: match.before, alpha: match.alpha, events }, running || match.state.phase === 'matchEnd' || !go ? dt : 0);
      const next = hudState(match.state);
      if (!sameHud(shown, next)) setHud((shown = next));
    };
    raf = requestAnimationFrame(loop);
    // for the browser tests: read what the ring really shows
    (window as unknown as { __arcade?: unknown }).__arcade = { match, stage };
    return () => {
      cancelAnimationFrame(raf);
      watch?.disconnect();
      stage.dispose();
      delete (window as unknown as { __arcade?: unknown }).__arcade;
    };
  }, []);

  // the combo counter goes away by itself
  useEffect(() => {
    if (!combo) return;
    const id = setTimeout(() => setCombo(null), 1100);
    return () => clearTimeout(id);
  }, [combo]);

  useEffect(() => {
    if (!found) return;
    const id = setTimeout(() => setFound(null), 1500);
    return () => clearTimeout(id);
  }, [found]);

  useEffect(() => {
    const keys = held.current;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || blockedRef.current) return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        setPaused(true);
        return;
      }
      const b = ARCADE_KEYS[e.code];
      if (!b) return;
      e.preventDefault(); // Space and the arrows must not press a focused button or scroll
      if (!e.repeat) keys.press(e.code, b);
    };
    const up = (e: KeyboardEvent) => {
      if (ARCADE_KEYS[e.code]) {
        keys.release(e.code);
        if (!blockedRef.current) e.preventDefault();
      }
    };
    const away = () => {
      keys.clear();
      if (match.state.phase !== 'matchEnd') setPaused(true);
    };
    const hidden = () => {
      if (document.hidden) away();
    };
    const finger = (e: PointerEvent) => {
      if (e.pointerType === 'touch') setTouch(true);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', away);
    window.addEventListener('gamepaddisconnected', away); // a flat battery must not lose the round
    window.addEventListener('pointerdown', finger);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', away);
      window.removeEventListener('gamepaddisconnected', away);
      window.removeEventListener('pointerdown', finger);
      document.removeEventListener('visibilitychange', hidden);
      keys.clear();
    };
  }, [match]);

  const banner = hud.banner === '' ? '' : hud.banner === 'wins' ? t('arcade.banner.wins', { name: names[hud.who ?? 0] }) : t(`arcade.banner.${hud.banner}`, { n: hud.round });

  const pad = (b: HoldName, content: JSX.Element | string) => {
    const off = (e: JSX.TargetedPointerEvent<HTMLButtonElement>) => held.current.release(`p${e.pointerId}`);
    return (
      <button
        type="button"
        key={b}
        tabIndex={-1}
        class={cx('ar-pad__btn', `ar-pad__btn--${b}`, ((b === 'power' && (hud.can[0] & 7) !== 0) || (b === 'special' && (hud.can[0] & 8) !== 0)) && 'is-ready', b === 'power' && hud.meter[0] >= 100 && 'is-super')}
        aria-label={t(`arcade.button.${b}`)}
        data-button={b}
        onPointerDown={(e) => {
          e.preventDefault();
          if (!blockedRef.current) held.current.press(`p${e.pointerId}`, b);
        }}
        onPointerUp={off}
        onPointerCancel={off}
        onPointerLeave={off}
        onContextMenu={(e) => e.preventDefault()}
      >
        {content}
      </button>
    );
  };

  const corner = (i: 0 | 1) => (
    <div class={cx('ar-bar', i === 1 && 'ar-bar--foe')}>
      <span class="ar-bar__pic" aria-hidden="true">
        <Portrait appearance={(i === 0 ? card.me : card.foe).appearance} size="100%" ring={null} />
      </span>
      <div class="ar-bar__main">
        <div class="ar-bar__name">
          <Truncate text={names[i]} />
          <span class="ar-bar__wins" role="img" aria-label={t('arcade.wins', { n: hud.wins[i] })}>
            {[1, 2].map((n) => (
              <i key={n} class={hud.wins[i] >= n ? 'is-on' : undefined} />
            ))}
          </span>
        </div>
        <div class={cx('ar-health', hud.health[i] <= 25 && 'is-low')} role="meter" aria-label={t('arcade.health', { name: names[i] })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={hud.health[i]}>
          <span class="ar-health__ghost" style={{ transform: `scaleX(${hud.health[i] / 100})` }} />
          <span class="ar-health__fill" style={{ transform: `scaleX(${hud.health[i] / 100})` }} />
        </div>
        <div class={cx('ar-meter', hud.meter[i] >= 100 && 'is-full')} role="meter" aria-label={t('arcade.power', { name: names[i] })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={hud.meter[i]}>
          <span style={{ transform: `scaleX(${hud.meter[i] / 100})` }} />
          {hud.meter[i] >= 100 ? <b>{t(`arcade.pw.${(i === 0 ? card.me : card.foe).power}.super`)}</b> : null}
        </div>
        {hud.on[i] ? (
          <div class="ar-on">
            {hud.on[i].split(' ').map((k) => (
              <span key={k} class={`ar-on__${k}`}>
                {t(`arcade.on.${k}`)}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );

  const winner = match.state.winner;
  return (
    <div class={cx('sh-screen ar-fight ui-interactive', touch && 'has-pad')} data-testid="arcade-fight" data-phase={match.state.phase}>
      <div class="ar-fight__view" ref={wrap}>
        <canvas ref={canvas} aria-label={t('arcade.canvas', { a: names[0], b: names[1] })} role="img" />
      </div>
      <div class="ar-top">
        {corner(0)}
        <div class="ar-clock" role="timer" aria-label={t('arcade.clock', { n: hud.clock })}>
          {hud.clock}
        </div>
        {corner(1)}
      </div>
      <div class="ar-pausebtn">
        <IconButton icon="pause" label={t('arcade.pause')} variant="glass" onClick={() => setPaused(true)} />
      </div>
      {combo ? (
        <div class={cx('ar-combo', combo.side === 1 && 'ar-combo--foe')} key={`${combo.side}:${combo.at}`} aria-hidden="true">
          <b>{combo.n}</b> {t('arcade.combo')}
        </div>
      ) : null}
      {found ? (
        <div class="ar-found" key={found.at} role="status">
          {found.text}
        </div>
      ) : null}
      {ready && banner ? (
        <div class={cx('ar-banner', `ar-banner--${hud.banner}`)} key={banner} aria-hidden="true">
          {banner}
        </div>
      ) : null}
      <div class="u-sr-only" role="status" aria-live="polite">
        {ready ? banner : t('arcade.loading')}
      </div>
      {ready ? null : (
        <div class="ar-loading" data-testid="arcade-loading">
          <Spinner size="2rem" />
          <span>{t('arcade.loading')}</span>
        </div>
      )}
      {offline ? <p class="ar-note">{t('arcade.standIn')}</p> : null}
      {touch ? (
        <div class="ar-pad" aria-label={t('arcade.pad')} role="group">
          <div class="ar-pad__move">{PAD.map((p) => pad(p.button, <Icon name={p.icon!} size="1.75rem" />))}</div>
          <div class="ar-pad__act">{ACTIONS.map((b) => pad(b, t(`arcade.button.${b}`)))}</div>
        </div>
      ) : (
        <div class="ar-hint" aria-hidden="true">
          {padKind ? t('arcade.hintPad', PAD_LABELS[padKind] as Record<string, string>) : t('arcade.hint')}
        </div>
      )}
      {paused && !hud.done ? (
        <Modal onClose={() => setPaused(false)} title={t('arcade.paused')} size="sm" class="ar-dialog">
          <ControlsHelp />
          <p class="ar-help__tip">{t('arcade.tips')}</p>
          <ViolenceSwitches />
          <div class="ar-dialog__acts">
            <Button variant="primary" block icon="play" onClick={() => setPaused(false)} data-autofocus>
              {t('arcade.resume')}
            </Button>
            <Button block icon="users" onClick={onChange}>
              {t('arcade.change')}
            </Button>
            <Button block variant="ghost" icon="quit" onClick={onLeave}>
              {t('arcade.leave')}
            </Button>
          </div>
        </Modal>
      ) : null}
      {hud.done ? (
        <Modal onClose={onChange} title={winner === null ? t('arcade.result.draw') : t('arcade.result.wins', { name: names[winner] })} subtitle={t(winner === 0 ? 'arcade.result.you' : winner === 1 ? 'arcade.result.computer' : 'arcade.result.drawText')} size="sm" class="ar-dialog" backdrop="none" showClose={false} closeOnBackdrop={false}>
          <div class="ar-dialog__acts" data-testid="arcade-result" data-winner={winner === null ? 'draw' : winner === 0 ? 'player' : 'computer'}>
            {prize ? (
              <p class="ar-prize" data-testid="arcade-prize">
                <b>{t('arcade.result.xp', { n: prize.xp })}</b>
                {prize.level !== null ? <span>{t('arcade.result.level', { n: prize.level })}</span> : null}
                {prize.next !== null ? <span>{prize.next}</span> : null}
              </p>
            ) : null}
            <Button variant="primary" block icon="refresh" onClick={onRematch} data-autofocus>
              {t('arcade.rematch')}
            </Button>
            <Button block icon="users" onClick={onChange}>
              {t('arcade.change')}
            </Button>
            <Button block variant="ghost" icon="quit" onClick={onLeave}>
              {t('arcade.leave')}
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
