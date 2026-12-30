/** Choosing a power and spending earned points before a fight (docs/ARCADE_FIGHT.md). */
import type { ComponentChildren } from 'preact';
import { ABILITY_LEVELS, BODY_SIGNATURES, CLASSES, EFFECT_WORDS, SHAPES, signatureParts, TEMPOS, type FightClass, type Signature } from '../../arcade/kit';
import { FIGHT_POWERS, POWER_SLOTS, STAT_MAX, STAT_STEP, STATS, type FightPower } from '../../arcade/powers';
import { canChooseSignature, chooseSignature, freePoints, levelOf, resetPoints, spendPoint, spent } from '../../arcade/progress';
import { t } from '../../i18n';
import { useGame } from '../hooks';
import { Button } from '../common/Button';
import { Toggle } from '../common/Toggle';
import { cx } from '../common/cx';

/** Two choices of their own: neither turns the other on or off, and neither changes who wins. */
export function ViolenceSwitches() {
  const game = useGame();
  return (
    <>
      {(['blood', 'extreme'] as const).map((k) => (
        <div class="ar-switch" key={k} data-look={k}>
          <span>
            <b id={`ar-${k}-label`}>{t(`arcade.${k}`)}</b>
            <small id={`ar-${k}-text`}>{t(`arcade.${k}.text`)}</small>
          </span>
          <Toggle checked={game.arcadeProgress[k]} onChange={(on) => game.updateArcade((p) => ({ ...p, [k]: on }))} labelledBy={`ar-${k}-label`} describedBy={`ar-${k}-text`} />
        </div>
      ))}
    </>
  );
}

/** What a special power is called: its own name on a body of the game, its parts on one the player set up. */
export function signatureName(body: string, s: Signature): string {
  const { shape, effect, tempo } = signatureParts(s);
  if (!canChooseSignature(body) && BODY_SIGNATURES[body] === s) return t(`arcade.sig.${body}`);
  return t('arcade.sig.made', { tempo: t(`arcade.sig.tempo.${tempo}`), effect: t(`arcade.sig.effect.${effect}`), shape: t(`arcade.sig.shape.${shape}`) });
}

/** The one special power of the chosen fighter. The plain body and own characters pick theirs, from words only. */
export function SignaturePanel({ body, name, signature }: { body: string; name: string; signature: Signature }) {
  const game = useGame();
  const parts = signatureParts(signature);
  const row = <T extends string>(key: 'shape' | 'effect' | 'tempo', values: readonly T[], value: T) => (
    <div class="ar-sig__row" data-sig={key}>
      <span id={`ar-sig-${key}`}>{t(`arcade.sig.${key}`)}</span>
      <div class="ar-chips" role="group" aria-labelledby={`ar-sig-${key}`}>
        {values.map((v) => (
          <button type="button" key={v} class="ar-chip" aria-pressed={v === value ? 'true' : 'false'} data-value={v}
            onClick={() => game.updateArcade((p) => { const n = { ...parts, [key]: v }; return chooseSignature(p, body, `${n.shape}-${n.effect}-${n.tempo}` as Signature); })}>
            <span class="ar-chip__name">{t(`arcade.sig.${key}.${v}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <section class="ar-sig" aria-labelledby="ar-sig-label" data-testid="arcade-signature" data-signature={signature}>
      <h2 class="ar-pick__label" id="ar-sig-label">
        {t('arcade.sig', { name })}
      </h2>
      <ul class="ar-moves">
        <li>
          <b>{signatureName(body, signature)}</b>
          <small>{t('arcade.slot.signature')}</small>
          <span>
            {t(`arcade.sig.shape.${parts.shape}.text`)} {t(`arcade.sig.effect.${parts.effect}.text`)} {t(`arcade.sig.tempo.${parts.tempo}.text`)}
          </span>
        </li>
      </ul>
      {canChooseSignature(body) ? (
        <>
          {row('shape', SHAPES, parts.shape)}
          {row('effect', EFFECT_WORDS, parts.effect)}
          {row('tempo', TEMPOS, parts.tempo)}
          <p class="ar-help__tip">{t('arcade.sig.fair')}</p>
        </>
      ) : null}
    </section>
  );
}

/** Four classes; each opens three abilities as the player's level rises. */
export function ClassPanel({ cls }: { cls: FightClass }) {
  const game = useGame();
  const { level } = levelOf(game.arcadeProgress.xp);
  return (
    <section class="ar-class" aria-labelledby="ar-class-label">
      <h2 class="ar-pick__label" id="ar-class-label">
        {t('arcade.class')}
      </h2>
      <div class="ar-chips">
        {CLASSES.map((c) => (
          <button type="button" key={c} class="ar-chip" aria-pressed={c === cls ? 'true' : 'false'} onClick={() => game.updateArcade((p) => ({ ...p, cls: c }))} data-class={c}>
            <span class="ar-chip__name">{t(`build.role.${c}`)}</span>
          </button>
        ))}
      </div>
      <ul class="ar-moves">
        {ABILITY_LEVELS.map((at, i) => (
          <li key={at} class={cx(level < at && 'is-closed')} data-ability={i + 1} data-open={level >= at ? 'true' : 'false'}>
            <b>{t(`arcade.ab.${cls}.${i + 1}`)}</b>
            <small>{t(level >= at ? 'arcade.ab.open' : 'arcade.ab.closed', { n: at })}</small>
            <span>{t(`arcade.ab.${cls}.${i + 1}.text`)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PowerPanel({ power, children }: { power: FightPower; children?: ComponentChildren }) {
  const game = useGame();
  const p = game.arcadeProgress;
  const { level, into, need } = levelOf(p.xp);
  const free = freePoints(p);
  return (
    <>
      <section class="ar-powers" aria-labelledby="ar-powers-label">
        <h2 class="ar-pick__label" id="ar-powers-label">
          {t('arcade.powers')}
        </h2>
        <div class="ar-chips">
          {FIGHT_POWERS.map((id) => (
            <button type="button" key={id} class={cx('ar-chip', 'ar-power', `ar-power--${id}`)} aria-pressed={id === power ? 'true' : 'false'} onClick={() => game.updateArcade((x) => ({ ...x, power: id }))} data-power={id}>
              <i aria-hidden="true" />
              <span class="ar-chip__name">{t(`build.power.${id}`)}</span>
            </button>
          ))}
        </div>
        <ul class="ar-moves">
          {POWER_SLOTS.map((slot) => (
            <li key={slot}>
              <b>{t(`arcade.pw.${power}.${slot}`)}</b>
              <small>{t(`arcade.slot.${slot}`)}</small>
              <span>{t(`arcade.pw.${power}.${slot}.text`)}</span>
            </li>
          ))}
        </ul>
      </section>
      {children}
      <section class="ar-rank" aria-labelledby="ar-rank-label" data-testid="arcade-rank">
        <div class="ar-rank__head">
          <h2 class="ar-pick__label" id="ar-rank-label">
            {t('arcade.rank', { n: level })}
          </h2>
          <span>{need === 0 ? t('arcade.xpMax') : t('arcade.xp', { into, need })}</span>
          <b>{t('arcade.free', { n: free })}</b>
        </div>
        <div class="ar-rank__bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${need === 0 ? 1 : into / need})` }} />
        </div>
        <div class="ar-stats">
          {STATS.map((s) => (
            <div class="ar-stat" key={s} data-stat={s}>
              <span>
                <b>{t(`arcade.stat.${s}`)}</b> {p.points[s]}
              </span>
              <small>{t(`arcade.stat.${s}.text`, { n: p.points[s] * STAT_STEP[s] })}</small>
              <Button size="sm" disabled={free < 1 || p.points[s] >= STAT_MAX} aria-label={t('arcade.stat.add', { stat: t(`arcade.stat.${s}`) })} onClick={() => game.updateArcade((x) => spendPoint(x, s))}>
                +1
              </Button>
            </div>
          ))}
        </div>
        {spent(p.points) > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => game.updateArcade(resetPoints)}>
            {t('arcade.stat.reset')}
          </Button>
        ) : null}
        <p class="ar-help__tip">{t('arcade.rankNote')}</p>
        <ViolenceSwitches />
      </section>
    </>
  );
}
