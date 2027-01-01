/**
 * Sealed codes: the invites of an invite-only street, and its owner's key.
 *
 * A code is a random id followed by a seal that only the holder of the signing key can make, both in base64url. So a
 * server can refuse a made-up or altered code at the door, without looking anything up. Whether a real code is still
 * switched on is the street's own list (cloud/street/src/street.ts).
 *
 * PURE apart from WebCrypto, which browsers, Node and Cloudflare all have. Each kind of code is sealed for its own
 * purpose, so an invite can never pass as an owner key.
 */
const SEAL_BYTES = 16;
const SEAL_CHARS = 22;

export interface CodeKind {
  /** Goes into the seal. Change it to make every code of this kind invalid. */
  purpose: string;
  /** Random bytes in the id: a multiple of 3, so that the id has only one spelling. */
  idBytes: number;
}
export const INVITE: CodeKind = { purpose: 'street-invite:v1:', idBytes: 9 };
export const OWNER_KEY: CodeKind = { purpose: 'street-owner:v1:', idBytes: 18 };

/** The browser offers its invite as a WebSocket subprotocol: page code cannot set any other header. */
export const INVITE_SUBPROTOCOL_PREFIX = 'invite.';
/** ...and beside it a random word the page makes up when it opens, so that a window that lost its line gets its own place back. */
export const WINDOW_SUBPROTOCOL_PREFIX = 'window.';
/** Random bytes in that word, and what it looks like. */
export const WINDOW_BYTES = 9;
export const isWindowWord = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{12}$/.test(v);

const idChars = (kind: CodeKind): number => (kind.idBytes / 3) * 4;
const B64URL = /^[A-Za-z0-9_-]+$/;
/** Looks like a code of this kind. Says nothing about whether it is real. */
export const isCode = (kind: CodeKind, v: unknown): v is string => typeof v === 'string' && v.length === idChars(kind) + SEAL_CHARS && B64URL.test(v);
export const isCodeId = (kind: CodeKind, v: unknown): v is string => typeof v === 'string' && v.length === idChars(kind) && B64URL.test(v);

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export const randomCode = (bytes: number): string => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
export const newCodeId = (kind: CodeKind): string => randomCode(kind.idBytes);

/** Compare without giving away, through the time it takes, how much of a guess was right. */
export function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface Sealer {
  /** The full code for an id. */
  code(id: string): Promise<string>;
  /** The id in a code, or null when the code was not made with this key for this purpose, letter for letter. */
  open(code: unknown): Promise<string | null>;
}

/** Throws when the signing key is missing or too short: a street without a key must not start, and never lets people in. */
export async function createSealer(secret: unknown, kind: CodeKind): Promise<Sealer> {
  if (typeof secret !== 'string' || secret.length < 40) throw new Error('the signing key is missing or too short');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const seal = async (id: string): Promise<string> => toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(kind.purpose + id))).subarray(0, SEAL_BYTES));
  return {
    code: async (id) => id + (await seal(id)),
    async open(code) {
      if (!isCode(kind, code)) return null;
      const id = code.slice(0, idChars(kind));
      // the text is compared, not the bytes it stands for: the last letter of a seal has spare bits, and a code with
      // those altered is not the code that was given out
      return sameText(code.slice(idChars(kind)), await seal(id)) ? id : null;
    },
  };
}

/** SHA-256 of a text as base64url: how a server remembers an owner key or a used setup code without holding it. */
export const hashText = async (text: string): Promise<string> => toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
