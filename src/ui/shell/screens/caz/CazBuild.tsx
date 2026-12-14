/**
 * Build tab: the MMO-style part of a zombie, chosen in the reference game's order (docs/CHARACTER_BUILD.md):
 * origin (cause of death) → power (rot power) and its role → weapon style → movement mode.
 *
 * The choices are saved with the zombie. The cause's home perk is live (phase 2, CAUSE_PERKS); rot-power life
 * abilities and Frontier fight moves are described as coming later, never as active, until those phases land.
 */
import { t } from '../../../../i18n';
import { Segmented } from '../../../common/Segmented';
import {
  CAUSE_IDS,
  MOVEMENT_FITS,
  MOVEMENT_IDS,
  POWER_ROLES,
  ROT_POWER_IDS,
  WEAPON_STYLE_IDS,
  draftSteps,
  homePerkApplies,
  normalizeDraft,
  type BuildDraft,
  type RoleId,
} from '../../../../shared/zombieBuild';
import { ChoiceGrid } from './ChoiceGrid';
import type { MemberEditorProps } from './CazLookTabs';

function Step({ n, id, title, hint, children }: { n: number; id: string; title: string; hint: string; children: preact.ComponentChildren }) {
  return (
    <section class="sh-build__step" aria-labelledby={id}>
      <h3 class="ui-section-title" id={id}>
        <span class="sh-build__n" aria-hidden="true">
          {n}
        </span>
        {title}
      </h3>
      <p class="sh-hint">{hint}</p>
      {children}
    </section>
  );
}

export function BuildTab({ member, update }: MemberEditorProps) {
  const draft: BuildDraft = normalizeDraft(member.build);
  const set = (patch: BuildDraft) => update({ build: { ...draft, ...patch } });
  const done = draftSteps(draft);
  const fits = draft.movement ? MOVEMENT_FITS[draft.movement] : [];
  return (
    <div class="sh-tab sh-tab--build" data-testid="caz-build">
      <p class="sh-hint">{t('build.intro')}</p>
      <p class="sh-build__progress" data-testid="caz-build-progress">
        {t('build.progress', { done, total: 5 })}
      </p>

      <Step n={1} id="caz-build-cause" title={t('build.cause')} hint={t('build.causeHint')}>
        <ChoiceGrid
          labelledBy="caz-build-cause"
          min="7rem"
          value={draft.cause ?? ''}
          onChange={(v) => set({ cause: v as BuildDraft['cause'] })}
          items={CAUSE_IDS.map((id) => ({ value: id, label: t(`build.cause.${id}`), tooltip: `${t(`build.cause.${id}.desc`)} ${t('build.activePerk', { perk: t(`build.cause.${id}.perk`) })}` }))}
        />
        {draft.cause ? (
          <p class="sh-build__detail" data-testid="caz-build-cause-detail">
            {t(`build.cause.${draft.cause}.desc`)}{' '}
            <em>{t(homePerkApplies(draft) ? 'build.activePerk' : 'build.pendingPerk', { perk: t(`build.cause.${draft.cause}.perk`) })}</em>
          </p>
        ) : null}
      </Step>

      <Step n={2} id="caz-build-power" title={t('build.power')} hint={t('build.powerHint')}>
        <ChoiceGrid
          labelledBy="caz-build-power"
          min="7rem"
          value={draft.power ?? ''}
          onChange={(v) => set({ power: v as BuildDraft['power'], role: POWER_ROLES[v as keyof typeof POWER_ROLES][0] })}
          items={ROT_POWER_IDS.map((id) => ({ value: id, label: t(`build.power.${id}`), tooltip: t(`build.power.${id}.desc`) }))}
        />
        {draft.power ? (
          <>
            <p class="sh-build__detail">{t(`build.power.${draft.power}.desc`)}</p>
            <div class="sh-build__role">
              <span id="caz-build-role">{t('build.role')}</span>
              <Segmented
                value={draft.role ?? POWER_ROLES[draft.power][0]}
                onChange={(v) => set({ role: v as RoleId })}
                ariaLabel={t('build.role')}
                size="sm"
                options={POWER_ROLES[draft.power].map((r) => ({ value: r, label: t(`build.role.${r}`), tooltip: t(`build.role.${r}.desc`) }))}
              />
            </div>
          </>
        ) : null}
      </Step>

      <Step n={3} id="caz-build-weapon" title={t('build.weapon')} hint={t('build.weaponHint')}>
        <ChoiceGrid
          labelledBy="caz-build-weapon"
          min="7rem"
          value={draft.weapon ?? ''}
          onChange={(v) => set({ weapon: v as BuildDraft['weapon'] })}
          items={WEAPON_STYLE_IDS.map((id) => ({ value: id, label: t(`build.weapon.${id}`), tooltip: t(`build.weapon.${id}.desc`) }))}
        />
      </Step>

      <Step n={4} id="caz-build-move" title={t('build.movement')} hint={t('build.movementHint')}>
        <ChoiceGrid
          labelledBy="caz-build-move"
          min="7rem"
          value={draft.movement ?? ''}
          onChange={(v) => set({ movement: v as BuildDraft['movement'] })}
          items={MOVEMENT_IDS.map((id) => ({ value: id, label: t(`build.movement.${id}`), tooltip: t(`build.movement.${id}.desc`) }))}
        />
        {draft.movement ? (
          <p class="sh-build__detail">
            {t(`build.movement.${draft.movement}.desc`)}
            {fits.length ? ` ${t('build.fits', { list: fits.map((f) => t(`build.any.${f}`)).join(', ') })}` : ''}
          </p>
        ) : null}
      </Step>

      <p class="sh-hint sh-build__phase">{t('build.phaseNote')}</p>
    </div>
  );
}
