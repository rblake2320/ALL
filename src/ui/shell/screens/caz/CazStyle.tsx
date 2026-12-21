/**
 * Style tab (phase 3, docs/CHARACTER_BUILD.md §5): walk, idle, stance and resting face from the approved lists of
 * zombie-build-system.md §3.6. Style is cosmetic: it is saved with the zombie and drawn by the renderer's style layer,
 * and never changes a number. The turntable shows the choices (Shuffle pose for the walk). The groan set is
 * chosen on the Voice tab, beside the pitch. Emotes and the signature pose are named as later updates, never offered.
 */
import { t } from '../../../../i18n';
import {
  FACE_STYLE_IDS,
  IDLE_STYLE_IDS,
  STANCE_IDS,
  WALK_STYLE_IDS,
  DEFAULT_STYLE,
  resolveStyle,
  type FullZombieStyle,
} from '../../../../shared/zombieStyle';
import { ChoiceGrid } from './ChoiceGrid';
import type { MemberEditorProps } from './CazLookTabs';

type Slot = keyof FullZombieStyle;

const label = (slot: Slot, id: string): string => {
  const name = t(`style.${slot}.${id}`);
  return DEFAULT_STYLE[slot] === id ? t('style.default', { name }) : name;
};

export function StyleSection({ slot, ids, value, onChange }: { slot: Slot; ids: readonly string[]; value: string; onChange: (v: string) => void }) {
  const id = `caz-style-${slot}`;
  return (
    <section class="sh-build__step" aria-labelledby={id}>
      <h3 class="ui-section-title" id={id}>
        {t(`style.${slot}`)}
      </h3>
      <p class="sh-hint">{t(`style.${slot}Hint`)}</p>
      <ChoiceGrid
        labelledBy={id}
        min="7rem"
        value={value}
        onChange={onChange}
        items={ids.map((v) => ({ value: v, label: label(slot, v), tooltip: t(`style.${slot}.${v}.desc`) }))}
      />
      <p class="sh-build__detail" data-testid={`${id}-detail`}>
        {t(`style.${slot}.${value}.desc`)}
      </p>
    </section>
  );
}

export function StyleTab({ member, update }: MemberEditorProps) {
  const style = resolveStyle(member.style);
  // the patch replaces the whole style; cazState keeps listed non-default slots only
  const set = (slot: Slot, v: string) => update({ style: { ...style, [slot]: v } });
  return (
    <div class="sh-tab sh-tab--style" data-testid="caz-style">
      <p class="sh-hint">{t('style.intro')}</p>
      <p class="sh-hint">{t('style.previewHint')}</p>
      <StyleSection slot="walk" ids={WALK_STYLE_IDS} value={style.walk} onChange={(v) => set('walk', v)} />
      <StyleSection slot="idle" ids={IDLE_STYLE_IDS} value={style.idle} onChange={(v) => set('idle', v)} />
      <StyleSection slot="stance" ids={STANCE_IDS} value={style.stance} onChange={(v) => set('stance', v)} />
      <StyleSection slot="face" ids={FACE_STYLE_IDS} value={style.face} onChange={(v) => set('face', v)} />
      <p class="sh-hint sh-build__phase">{t('style.phaseNote')}</p>
    </div>
  );
}
