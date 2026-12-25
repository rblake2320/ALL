/**
 * The setup code: how the person who put the street online becomes its owner. It is a secret of the deployment
 * (SETUP_CODE), works for a day and once (book.ts remembers its hash), and travels in the part of a link after "#",
 * which browsers never send anywhere.
 *
 *   <the second it stops working, in base 36>.<32 random bytes, base64url>
 */
import { randomCode, sameText } from '../../../src/shared/townNet/seal';

export const SETUP_LASTS_MS = 24 * 3_600_000;
const SHAPE = /^[0-9a-z]{6,8}\.[A-Za-z0-9_-]{43}$/;

export const newSetupCode = (now: number): string => `${Math.floor((now + SETUP_LASTS_MS) / 1000).toString(36)}.${randomCode(32)}`;

export function setupCodeWorks(given: unknown, real: unknown, now: number): 'ok' | 'wrong' | 'expired' {
  if (typeof real !== 'string' || !SHAPE.test(real)) return 'wrong'; // none is set: nobody can become the owner
  if (typeof given !== 'string' || !SHAPE.test(given) || !sameText(given, real)) return 'wrong';
  return now < parseInt(real.split('.')[0], 36) * 1000 ? 'ok' : 'expired';
}
