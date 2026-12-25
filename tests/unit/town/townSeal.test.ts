/**
 * Sealed codes (src/shared/townNet/seal.ts): the invites and the owner key of the invite-only street. What must hold:
 * nobody without the signing key can make one, one altered letter is enough to refuse it, and one kind never passes
 * as the other.
 */
import { describe, expect, it } from 'vitest';
import { createSealer, hashText, INVITE, isCode, isCodeId, newCodeId, OWNER_KEY, randomCode, sameText, type CodeKind } from '../../../src/shared/townNet/seal';

const SECRET = 'k'.repeat(20) + randomCode(32);
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

describe.each([['invite', INVITE, 34], ['owner key', OWNER_KEY, 46]] as [string, CodeKind, number][])('%s', (_name, kind, length) => {
  it('a real code opens to its id, in any copy of the server with the same key', async () => {
    const id = newCodeId(kind);
    const code = await (await createSealer(SECRET, kind)).code(id);
    expect(code).toHaveLength(length);
    expect(isCode(kind, code)).toBe(true);
    expect(await (await createSealer(SECRET, kind)).open(code)).toBe(id);
  });

  it('EVERY single changed letter is refused, the last one included', async () => {
    const s = await createSealer(SECRET, kind);
    const code = await s.code(newCodeId(kind));
    for (let i = 0; i < code.length; i++) {
      for (const c of [ALPHABET[(ALPHABET.indexOf(code[i]) + 1) % 64], ALPHABET[(ALPHABET.indexOf(code[i]) + 16) % 64], ALPHABET[(ALPHABET.indexOf(code[i]) + 63) % 64]]) {
        expect(await s.open(code.slice(0, i) + c + code.slice(i + 1)), `letter ${i} -> ${c}`).toBeNull();
      }
    }
  });

  it('control: comparing the bytes instead of the letters would let altered last letters through', async () => {
    const s = await createSealer(SECRET, kind);
    const code = await s.code(newCodeId(kind));
    const bytes = (c: string): string => atob(c.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(c.length / 4) * 4, '='));
    const last = ALPHABET.indexOf(code.at(-1)!);
    const altered = code.slice(0, -1) + ALPHABET[last ^ 1];
    expect(altered).not.toBe(code);
    expect(bytes(altered.slice(-22))).toBe(bytes(code.slice(-22)));
  });

  it('refuses a code sealed with another key, or for another purpose', async () => {
    const id = newCodeId(kind);
    const other = await createSealer(randomCode(48), kind);
    const purpose = await createSealer(SECRET, { ...kind, purpose: kind.purpose.replace('v1', 'v2') });
    const s = await createSealer(SECRET, kind);
    expect(await s.open(await other.code(id))).toBeNull();
    expect(await s.open(await purpose.code(id))).toBeNull();
    expect(await s.open(await s.code(id))).toBe(id);
  });

  it('refuses everything that is not a code, without throwing', async () => {
    const s = await createSealer(SECRET, kind);
    const real = await s.code(newCodeId(kind));
    for (const v of ['', ' ', real + 'A', real.slice(1), ` ${real}`, `${real}\n`, real.replace(/.$/, '='), 'é'.repeat(length), 'A'.repeat(length), null, undefined, 42, {}, [real], 'A'.repeat(100_000)]) {
      expect(await s.open(v), JSON.stringify(v)?.slice(0, 60)).toBeNull();
    }
  });
});

describe('the pieces', () => {
  it('ids do not repeat and use the whole alphabet', () => {
    const ids = Array.from({ length: 5000 }, () => newCodeId(INVITE));
    expect(new Set(ids).size).toBe(5000);
    expect(new Set(ids.join(''))).toEqual(new Set(ALPHABET));
    expect(ids.every((i) => isCodeId(INVITE, i))).toBe(true);
    expect(isCodeId(OWNER_KEY, ids[0])).toBe(false);
  });
  it('without a proper signing key nothing starts, so nobody is let in by accident', async () => {
    for (const bad of [undefined, null, '', 'short', 'x'.repeat(39), 42]) await expect(createSealer(bad, INVITE)).rejects.toThrow(/signing key/);
  });
  it('sameText is true for equal texts only', () => {
    expect(sameText('abc', 'abc')).toBe(true);
    for (const [a, b] of [['abc', 'abd'], ['abc', 'ab'], ['ab', 'abc'], ['', 'a'], ['a', ''], ['abc\0', 'abc']]) expect(sameText(a, b), `${a}|${b}`).toBe(false);
    expect(sameText('', '')).toBe(true);
  });
  it('hashText is SHA-256', async () => {
    expect(await hashText('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  });
});
