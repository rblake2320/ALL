/** Choosing a power and spending earned points before a fight (docs/ARCADE_FIGHT.md). */
import { FIGHT_POWERS, POWER_SLOTS, STAT_MAX, STAT_STEP, STATS, type FightPower } from '../../arcade/powers';
import { freePoints, levelOf, resetPoints, spendPoint, spent } from '../../arcade/progress';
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

export function PowerPanel({ power }: { power: FightPower }) {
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
