/**
 * The street's front door (a Cloudflare Worker): serves the two pages, turns away everybody without a real invite, and
 * passes the owner's commands on. Nobody reaches the live room (street.ts) without a sealed code.
 *
 * Addresses are used for the "too many tries" limits only. They are never stored, logged or handed to the room.
 */
import { buildCsp } from '../../../electron/csp';
import { addressKey } from '../../../src/shared/townNet/address';
import { TOWN_PROTOCOL_VERSION, TOWN_SUBPROTOCOL, type ByeReason } from '../../../src/shared/townNet/protocol';
import { createSealer, hashText, INVITE, INVITE_SUBPROTOCOL_PREFIX, isWindowWord, newCodeId, OWNER_KEY, WINDOW_SUBPROTOCOL_PREFIX, type Sealer } from '../../../src/shared/townNet/seal';
import { setupCodeWorks } from './setup';
import { BYE_HEADER, INVITE_HEADER, WINDOW_HEADER, type Answer } from './street';

export { Street } from './street';

/** The owner page's sign-in: `__Host-` cookies are only accepted over HTTPS and only ever sent to this address. */
const COOKIE = '__Host-street-owner';
const COOKIE_RULES = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const MAX_BODY = 2048;

const COMMON: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};
const PAGE: Record<string, string> = {
  ...COMMON,
  'content-type': 'text/html; charset=utf-8',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), midi=(), serial=(), hid=(), bluetooth=(), display-capture=()',
};
const text = (status: number, body: string, more: Record<string, string> = {}): Response => new Response(body, { status, headers: { ...COMMON, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...more } });
const json = (status: number, body: string, more: Record<string, string> = {}): Response => new Response(body, { status, headers: { ...COMMON, 'content-type': 'application/json', 'cache-control': 'no-store', ...more } });
const refuse = (status: number, error: string, more: Record<string, string> = {}): Response => json(status, JSON.stringify({ error }), more);

/** The two seals, made once per running copy of the Worker. Without a signing key nothing works and nobody gets in. */
let seals: Promise<{ invite: Sealer; owner: Sealer }> | null = null;
const sealers = (env: Env): Promise<{ invite: Sealer; owner: Sealer }> =>
  (seals ??= Promise.all([createSealer(env.INVITE_KEY, INVITE), createSealer(env.INVITE_KEY, OWNER_KEY)]).then(([invite, owner]) => ({ invite, owner })));

/** The one street, made near the east of North America the first time it is asked for. */
const room = (ctx: ExecutionContext) => ctx.exports.Street.getByName('mildew-lane', { locationHint: 'enam' });
const caller = (req: Request): string => addressKey(req.headers.get('cf-connecting-ip') ?? 'inside');
const ownSocket = (url: URL): string => `${url.protocol === 'http:' ? 'ws' : 'wss'}://${url.host}`;

async function page(file: string, csp: string, cache: string, req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed', { allow: 'GET, HEAD' });
  const res = await env.ASSETS.fetch(new URL(file, req.url));
  if (!res.ok) return text(500, 'The page is missing from this build.');
  return new Response(req.method === 'HEAD' ? null : res.body, { headers: { ...PAGE, 'content-security-policy': csp, 'cache-control': cache } });
}

/** Tell a page why it cannot come in. A browser never shows page code a refused connection's reason, so it is let in, told, and let go. */
function goodbye(why: ByeReason, protocol: string): Response {
  const pair = new WebSocketPair();
  pair[1].accept();
  pair[1].send(JSON.stringify({ t: 'bye', reason: why }));
  pair[1].close(1008, why);
  return new Response(null, { status: 101, webSocket: pair[0], headers: { 'sec-websocket-protocol': protocol } });
}

async function join(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return text(426, 'This address is for the street page.', { upgrade: 'websocket' });
  if (req.headers.get('origin') !== url.origin) return text(403, 'Not from this page.');
  if (!(await env.JOIN_LIMIT.limit({ key: caller(req) })).success) return text(429, 'Too many tries. Wait a minute.', { 'retry-after': '60' });
  const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((p) => p.trim());
  const speaks = offered.find((p) => /^street\.v\d{1,4}$/.test(p));
  if (!speaks) return text(400, 'Not a street page.');
  if (speaks !== TOWN_SUBPROTOCOL) return goodbye('version', speaks);
  const code = offered.find((p) => p.startsWith(INVITE_SUBPROTOCOL_PREFIX))?.slice(INVITE_SUBPROTOCOL_PREFIX.length);
  const invite = await (await sealers(env)).invite.open(code);
  if (!invite) return goodbye('invite', speaks);
  const window = offered.find((p) => p.startsWith(WINDOW_SUBPROTOCOL_PREFIX))?.slice(WINDOW_SUBPROTOCOL_PREFIX.length);
  // a request of our own: nothing the visitor sent reaches the room except the invite's id and the window's random word
  const answer = await room(ctx).fetch('https://street/join', { headers: { upgrade: 'websocket', [INVITE_HEADER]: invite, [WINDOW_HEADER]: isWindowWord(window) ? window : '' } });
  const why = answer.headers.get(BYE_HEADER);
  return why ? goodbye(why as ByeReason, speaks) : answer;
}

const cookieKey = (req: Request): string | null => {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE) return v ?? null;
  }
  return null;
};
const keepCookie = (key: string): Record<string, string> => ({ 'set-cookie': `${COOKIE}=${key}; ${COOKIE_RULES}; Max-Age=${30 * 86_400}` });
const dropCookie: Record<string, string> = { 'set-cookie': `${COOKIE}=; ${COOKIE_RULES}; Max-Age=0` };

async function ownerCall(name: string, req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  // every call is a POST with JSON from the owner page itself: another web site can send neither from a visitor's browser
  if (req.method !== 'POST') return refuse(405, 'Method not allowed', { allow: 'POST' });
  if (req.headers.get('origin') !== url.origin) return refuse(403, 'Not from this page.');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return refuse(415, 'JSON only.');
  const size = Number(req.headers.get('content-length') ?? Number.NaN);
  if (!(size <= MAX_BODY)) return refuse(413, 'Too long.');
  let body: Record<string, unknown>;
  try {
    const v: unknown = await req.json();
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object');
    body = v as Record<string, unknown>;
  } catch {
    return refuse(400, 'Not JSON.');
  }

  const { owner } = await sealers(env);
  const newKey = async (): Promise<{ key: string; hash: string }> => {
    const key = await owner.code(newCodeId(OWNER_KEY));
    return { key, hash: await hashText(key) };
  };

  if (name === 'claim' || name === 'signin') {
    if (!(await env.OWNER_LIMIT.limit({ key: caller(req) })).success) return refuse(429, 'Too many tries. Wait a minute.', { 'retry-after': '60' });
    if (name === 'claim') {
      const state = setupCodeWorks(body.code, env.SETUP_CODE, Date.now());
      if (state !== 'ok') return refuse(403, state === 'expired' ? 'This setup link has expired.' : 'This setup link does not work.');
      const { key, hash } = await newKey();
      if (!(await room(ctx).claim(await hashText(body.code as string), hash))) return refuse(403, 'This setup link has been used already.');
      return json(200, JSON.stringify({ key }), keepCookie(key));
    }
    const real = (await owner.open(body.key)) !== null;
    if (!real || !(await room(ctx).isOwner(await hashText(body.key as string)))) return refuse(403, 'That is not the owner key of this street.');
    return json(200, '{}', keepCookie(body.key as string));
  }
  if (name === 'signout') return json(200, '{}', dropCookie);

  const key = cookieKey(req);
  // a made-up cookie is turned away here, without waking the room
  if (key === null || (await owner.open(key)) === null) return refuse(401, 'signin', key === null ? {} : dropCookie);
  const mine = await hashText(key);
  if (name === 'rekey') {
    const next = await newKey();
    const done: Answer = await room(ctx).owner(mine, name, { hash: next.hash }, url.origin);
    return done.status === 200 ? json(200, JSON.stringify({ key: next.key }), keepCookie(next.key)) : json(done.status, done.json);
  }
  const answer: Answer = await room(ctx).owner(mine, name, body, url.origin);
  // no refusal takes the sign-in away: this browser may have got a new key while an older question was still on its way
  return json(answer.status, answer.json);
}

/** The owner page runs its own two files and talks to this address, nothing else. */
const ownerCsp = (url: URL): string =>
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ${ownSocket(url)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** The machine a test runs on, which has no certificate. Everywhere else the street speaks https only. */
const THIS_MACHINE = /^(localhost|127\.0\.0\.1|\[::1\])$/;

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (url.protocol === 'http:' && !THIS_MACHINE.test(url.hostname)) {
    // workers.dev answers plain http too, and a page loaded that way would send its invite where others can read it
    url.protocol = 'https:';
    return text(308, 'This street speaks https only.', { location: url.href });
  }
  switch (url.pathname) {
    case '/':
      return page('/street.html', buildCsp({ connect: [ownSocket(url)] }), 'no-cache', req, env);
    case '/owner':
      return page('/owner.html', ownerCsp(url), 'no-store', req, env);
    case '/ws':
      return join(req, url, env, ctx);
    case '/healthz':
      await sealers(env); // fails when the signing key is missing
      return json(200, JSON.stringify({ ok: true, v: TOWN_PROTOCOL_VERSION, code: env.VERSION.tag || 'local' }));
    case '/robots.txt':
      return text(200, 'User-agent: *\nDisallow: /\n');
  }
  if (url.pathname.startsWith('/api/owner/')) return ownerCall(url.pathname.slice('/api/owner/'.length), req, url, env, ctx);
  return text(404, 'Nothing here.');
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      // the reason goes to the owner's log, never to the visitor
      console.error(JSON.stringify({ event: 'fault', where: 'door', reason: (e instanceof Error ? e.message : String(e)).slice(0, 200) }));
      return text(503, 'The street has a problem right now. Try again in a minute.', { 'retry-after': '60' });
    }
  },
} satisfies ExportedHandler<Env>;
