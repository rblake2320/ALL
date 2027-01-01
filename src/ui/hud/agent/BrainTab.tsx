/**
 * Agent panel "Brain" tab (docs/systems/brain-tank.md): how full this zombie's Brain Tank is and what filled it, what it can learn with a full
 * one, and what it has learned. Every change is ONE `GameController.brain` command (journaled, validated by the sim).
 *
 * Accessibility: the tank is a labelled meter whose number is also written out, "Learn" names what is learned, a habit's switch is a real
 * checkbox with a visible label, and phone mode gives every control a 44 px target. Nothing is told by colour alone.
 */
import type { GameController } from '../../../game/contracts';
import type { AgentSummary } from '../../../sim/contracts';
import type { BrainView } from '../../../shared/brain';
import { hourLabel } from '../../../shared/jobs';
import { safe } from '../lib/safe';
import { Button } from '../parts/controls';
import { Icon } from '../parts/icons';
import { tip } from '../parts/tooltip';
import { ht } from '../strings';
import { TabHead } from './AgentPanel';
import './brain.css';

export function BrainTab({ game, summary }: { game: GameController; summary: AgentSummary }) {
  const v = safe('brain.view', () => game.sim?.brain?.(summary.id) ?? null, null);
  if (!v) return <p class="hud-brain__note">{ht('brain.unavailable')}</p>;
  const name = summary.firstName;
  const free = (safe('brain.autonomy', () => game.sim?.state.settings.autonomy, undefined) ?? 'full') === 'full';
  return (
    <div class="hud-brain" data-hint-anchor="brain-tab">
      <TabHead title={ht('brain.title')}>
        <span class="hud-tabhead__note u-num">{ht('brain.points', { points: v.points, size: v.size })}</span>
      </TabHead>
      <div class="hud-brain__top">
        <Tank v={v} />
        <div class="hud-brain__say">
          <p class="hud-brain__note" role="status">{v.full ? ht(v.more ? 'brain.full' : 'brain.full.none', { name }) : ht('brain.how', { name })}</p>
          {v.extra > 0 && <p class="hud-brain__note">{ht('brain.extra', { n: v.extra })}</p>}
          <p class="hud-brain__today u-num" tabIndex={0} {...tip({ title: ht('brain.today', { today: v.today, limit: v.dayLimit }), body: ht('brain.today.tip') })}>
            {ht('brain.today', { today: v.today, limit: v.dayLimit })}
          </p>
        </div>
      </div>
      {v.more && (
        <section aria-label={ht('brain.offers', { name })}>
          <h4 class="hud-brain__h">{ht(v.full ? 'brain.offers' : 'brain.offers.soon', { name })}</h4>
          <ul class={`hud-brain__list${v.full ? '' : ' is-soon'}`}>
            {v.offers.map((o) => (
              <li key={o.id} class="hud-brain__row" data-offer={o.id}>
                <Icon name={o.icon} size="1.1rem" />
                <span class="hud-brain__text">
                  <b>{o.label}</b>
                  {o.learned && <span class="hud-brain__badge">{ht('brain.own')}</span>}
                  <small>{o.about} {hours(o.from, o.to)}.</small>
                  {!o.here && <small class="hud-brain__warn">{notHere(o.needs)}</small>}
                </span>
                {v.full && <Button size="sm" variant="primary" label={ht('brain.learn')} aria-label={ht('brain.learn.aria', { what: o.label })} onClick={() => game.brain({ action: 'learn', agentId: summary.id, habitId: o.id })} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label={ht('brain.habits', { name })}>
        <h4 class="hud-brain__h">{ht('brain.habits', { name })}</h4>
        {v.habits.length === 0 ? (
          <p class="hud-brain__note">{ht('brain.habits.none')}</p>
        ) : (
          <ul class="hud-brain__list">
            {v.habits.map((h) => (
              <li key={h.id} class={`hud-brain__row${h.on ? '' : ' is-off'}`} data-habit={h.id}>
                <label class="hud-brain__switch">
                  <input type="checkbox" checked={h.on} aria-label={ht('brain.switch', { what: h.label })} onChange={(e) => game.brain({ action: 'habit', agentId: summary.id, habitId: h.id, on: (e.currentTarget as HTMLInputElement).checked })} />
                  <span class="hud-brain__text">
                    <b>{h.label}</b>
                    <small>{hours(h.hours[0], h.hours[1])}, {h.done > 0 ? ht('brain.done', { n: h.done }) : ht('brain.done.never')}</small>
                    {!h.here && <small class="hud-brain__warn">{notHere(h.needs)}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {!free && v.habits.length > 0 && <p class="hud-brain__note">{ht('brain.off')}</p>}
      </section>
      {v.log.length > 0 && (
        <section aria-label={ht('brain.log')}>
          <h4 class="hud-brain__h">{ht('brain.log')}</h4>
          <ul class="hud-brain__log">
            {v.log.map((l, i) => (
              <li key={i}>
                <span class="hud-brain__what">{l.what}</span>
                <span class="hud-brain__day">{ht('brain.log.row', { day: l.day })}</span>
                <span class="u-num">+{l.points}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const notHere = (needs: string | null): string => (needs ? ht('brain.here.not', { what: needs }) : ht('brain.here.not.plain'));
const hours = (from: number, to: number): string => ht('brain.hours', { from: hourLabel(from), to: hourLabel(to % 24) });

/** A brain in a jar: the liquid stands as high as the tank is full. */
function Tank({ v }: { v: BrainView }) {
  const top = 58 - 42 * v.fill;
  return (
    <div class={`hud-brain__tank${v.full ? ' is-full' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={v.size} aria-valuenow={Math.min(v.points, v.size)} aria-label={ht('brain.fill', { points: v.points, size: v.size })}>
      <svg viewBox="0 0 48 64" aria-hidden="true">
        <clipPath id="hud-brain-jar"><path d="M8 14h32c2 3 3 6 3 9v29c0 5-3 8-8 8H13c-5 0-8-3-8-8V23c0-3 1-6 3-9z" /></clipPath>
        <g clip-path="url(#hud-brain-jar)">
          <rect x="0" y="0" width="48" height="64" class="hud-brain__glass" />
          <rect x="0" y={top} width="48" height={64 - top} class="hud-brain__liquid" />
          <g class="hud-brain__lump">
            <path d="M24 27c-4-4-11-2-11 4-4 2-4 8 0 10 0 5 7 7 11 3 4 4 11 2 11-3 4-2 4-8 0-10 0-6-7-8-11-4z" />
            <path d="M24 27v17M17 33c2 0 3 1 3 3M31 33c-2 0-3 1-3 3M17 41c1-1 2-1 3 0M31 41c-1-1-2-1-3 0" class="hud-brain__folds" />
          </g>
        </g>
        <path d="M8 14h32c2 3 3 6 3 9v29c0 5-3 8-8 8H13c-5 0-8-3-8-8V23c0-3 1-6 3-9z" class="hud-brain__rim" />
        <rect x="6" y="6" width="36" height="8" rx="2" class="hud-brain__lid" />
      </svg>
    </div>
  );
}
