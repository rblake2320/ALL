/**
 * "Bring your own character" on the Body tab: add a 3D model from this device, then name it, choose its size or remove
 * it. The characters themselves are tiles in the body picker (CazBodyPicker). Everything stays on this device.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../../../i18n';
import { ImportError } from '../../../../render/characters/import/errors';
import { isOwnBodyId, onOwnBodies, ownBodies, type OwnBodyId, type OwnBodyInfo } from '../../../../shared/ownBodies';
import { MAX_OWN, OWN_NAME_MAX, OWN_SIZES, type OwnCharacters, type OwnSize } from '../../../../ownCharacters/contracts';
import type { BodyId } from '../../../../shared/cast';
import { Button } from '../../../common/Button';
import { ConfirmDialog } from '../../../common/ConfirmDialog';
import { Segmented } from '../../../common/Segmented';
import { TextInput } from '../../../common/TextInput';
import { useUid } from '../../../common/uid';
import { Icon } from '../../../icons';
import { useFreeTextNames } from '../../PresetNameField';

/** The own characters on this device, kept up to date. */
export function useOwnBodies(): OwnBodyInfo[] {
  const [list, setList] = useState(ownBodies);
  useEffect(() => {
    setList(ownBodies());
    return onOwnBodies(() => setList(ownBodies()));
  }, []);
  return list;
}

/** What to tell the player about a failed import. Anything unexpected reads as a file that could not be used. */
export function importErrorText(e: unknown): string {
  const code = e instanceof ImportError ? e.code : 'damaged';
  const parts = e instanceof ImportError ? e.parts.map((p) => t(`ownChar.part.${p}`)).join(', ') : '';
  return t(`ownChar.error.${code}`, { parts, max: MAX_OWN });
}

/** A name from the file's own name: "my_cool-zombie.glb" reads "my cool zombie". */
export function nameFromFile(file: string): string {
  return file.replace(/\.[^.]*$/, '').replace(/[_\-.]+/g, ' ').trim();
}

const SIZES = [...(Object.keys(OWN_SIZES) as (keyof typeof OWN_SIZES)[]), 'made'] as const;

export function sizeOf(c: { height: number; madeHeight: number | null }): OwnSize {
  const near = (h: number | null): boolean => h !== null && Math.abs(h - c.height) < 1e-3;
  if (near(c.madeHeight)) return 'made';
  return (Object.keys(OWN_SIZES) as (keyof typeof OWN_SIZES)[]).find((k) => near(OWN_SIZES[k])) ?? 'average';
}

export function OwnCharactersPanel({ own, value, onChange }: { own: OwnCharacters; value: BodyId; onChange: (v: BodyId) => void }) {
  const list = useOwnBodies();
  const freeText = useFreeTextNames();
  const input = useRef<HTMLInputElement>(null);
  const headingId = useUid();
  const sizeId = useUid();
  /** Progress 0..1 while a file is read; null = not reading one. */
  const [reading, setReading] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [removing, setRemoving] = useState<OwnBodyId | null>(null);
  const stop = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current = true; // leaving the tab stops a conversion that is still running
    };
  }, []);

  const selected = isOwnBodyId(value) ? own.list().find((c) => c.id === value) ?? null : null;
  const [name, setName] = useState('');
  useEffect(() => setName(selected?.name ?? ''), [selected?.id, selected?.name]);

  const fail = (e: unknown): void => {
    if (!mounted.current || (e instanceof ImportError && e.code === 'cancelled')) return;
    if (!(e instanceof ImportError)) console.warn('[own characters] unexpected failure', e);
    setError(importErrorText(e));
  };

  const add = async (file: File): Promise<void> => {
    stop.current = false;
    setError(null);
    setDone(null);
    setReading(0);
    try {
      const { MAX_FILE_BYTES } = await import('../../../../render/characters/import/glb');
      if (file.size > MAX_FILE_BYTES) throw new ImportError('tooBig', `${file.size}`); // before it is read into memory
      const c = await own.add(new Uint8Array(await file.arrayBuffer()), {
        name: freeText ? nameFromFile(file.name) : undefined,
        progress: (f) => mounted.current && setReading(f),
        cancelled: () => stop.current,
      });
      if (!mounted.current) return;
      onChange(c.id);
      setDone(t('ownChar.added', { name: c.name }));
    } catch (e) {
      fail(e);
    } finally {
      if (mounted.current) setReading(null);
    }
  };

  const change = async (fn: () => Promise<void>): Promise<void> => {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const saveName = (): void => {
    if (selected && name.trim() && name.trim() !== selected.name) void change(() => own.rename(selected.id, name));
    else if (selected && !name.trim()) setName(selected.name);
  };
  const pct = reading === null ? 0 : Math.round(reading * 100);

  return (
    <section class="sh-own" aria-labelledby={headingId} data-testid="own-characters">
      <div class="sh-own__head">
        <h4 class="sh-bodies__cat" id={headingId}>
          {t('ownChar.title')}
        </h4>
        <p class="sh-hint sh-hint--tight">{t(list.length ? 'ownChar.hintMore' : 'ownChar.hint')}</p>
      </div>
      <div class="sh-own__row">
        <input
          ref={input}
          type="file"
          accept=".glb,.vrm,model/gltf-binary"
          class="u-sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="own-file"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = ''; // so the same file can be picked again
            if (f && reading === null) void add(f);
          }}
        />
        <Button size="sm" variant="secondary" icon="plus" loading={reading !== null} disabled={reading !== null || busy} onClick={() => input.current?.click()} data-testid="own-add">
          {reading === null ? t('ownChar.add') : t('ownChar.reading', { pct })}
        </Button>
        {reading !== null ? (
          <Button size="sm" variant="ghost" onClick={() => (stop.current = true)}>
            {t('ownChar.stop')}
          </Button>
        ) : null}
      </div>
      <div role="status" aria-live="polite">
        {done ? <p class="sh-hint sh-hint--tight" data-testid="own-done">{done}</p> : null}
      </div>
      {error ? (
        <div class="sh-cast-lock" role="alert" data-testid="own-error">
          <Icon name="warning" size="1rem" />
          <p>{error}</p>
        </div>
      ) : null}
      {list.length && !own.durable ? <p class="sh-hint">{t('ownChar.notKept')}</p> : null}
      {isOwnBodyId(value) && !selected ? <p class="sh-hint" data-testid="own-missing">{t('ownChar.missing')}</p> : null}
      {selected ? (
        <div class="sh-own__edit" data-testid="own-edit">
          {freeText ? <TextInput label={t('ownChar.name')} value={name} maxLength={OWN_NAME_MAX} onInput={setName} onBlur={saveName} onEnter={saveName} disabled={busy} /> : null}
          <div class="sh-own__size">
            <span class="ui-field__label" id={sizeId}>
              {t('ownChar.size')}
            </span>
            <Segmented
              labelledBy={sizeId}
              size="sm"
              value={sizeOf(selected)}
              options={SIZES.filter((s) => s !== 'made' || selected.madeHeight !== null).map((s) => ({ value: s, label: t(`ownChar.size.${s}`), disabled: busy }))}
              onChange={(s) => void change(() => own.resize(selected.id, s))}
            />
          </div>
          <Button size="sm" variant="ghost" icon="trash" disabled={busy || reading !== null} onClick={() => setRemoving(selected.id)}>
            {t('ownChar.remove')}
          </Button>
        </div>
      ) : null}
      {removing ? (
        <ConfirmDialog
          danger
          icon="trash"
          title={t('ownChar.removeTitle', { name: list.find((c) => c.id === removing)?.name ?? '' })}
          text={t('ownChar.removeText')}
          confirmLabel={t('ownChar.remove')}
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            const id = removing;
            setRemoving(null);
            await change(() => own.remove(id));
            if (mounted.current && value === id && !own.list().some((c) => c.id === id)) onChange('classic');
          }}
        />
      ) : null}
    </section>
  );
}
