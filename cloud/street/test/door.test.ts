/**
 * The front door and the owner's commands, attacked on Cloudflare's own server software: the built Worker and room,
 * real HTTP and real WebSockets. Every "refused" has its control: the same thing done right gets in.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSealer, INVITE, newCodeId, OWNER_KEY, randomCode } from '../../../src/shared/townNet/seal';
import type { OwnerState } from '../src/api';
import { newSetupCode, SETUP_LASTS_MS, setupCodeWorks } from '../src/setup';
import { newAddress, newWindow, ROOM, sleep, TestStreet, type Player } from './street';

let s: TestStreet;
beforeAll(async () => {
  s = await TestStreet.start();
});
afterAll(() => s.close());
const get = (path: string, init?: RequestInit): Promise<Response> => fetch(new URL(path, s.url), init);

describe('the pages', () => {
  it('the street page may talk to its own address and nobody else, and cannot be put into another site', async () => {
    const res = await get('/');
    expect(res.status).toBe(200);
    const csp = res.headers.get('content-security-policy')!;
    expect(csp.match(/connect-src ([^;]*)/)![1]).toBe(`'self' data: blob: ws://${s.url.host}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp.match(/script-src ([^;]*)/)![1]).toBe("'self'");
    expect(Object.fromEntries(['referrer-policy', 'x-content-type-options', 'x-robots-tag', 'cache-control', 'cross-origin-opener-policy'].map((h) => [h, res.headers.get(h)]))).toEqual({
      'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-cache', 'cross-origin-opener-policy': 'same-origin',
    });
    expect(await res.text()).toContain('I am 18 or over');
  });
  it('the owner page allows no inline code or style, and has none', async () => {
    const res = await get('/owner');
    expect(res.headers.get('content-security-policy')).toBe(`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws://${s.url.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)|<style|\sstyle=|\son\w+=/);
  });
  it('page files with a content name are kept for ever, models are asked for again, and neither is run as anything else', async () => {
    const html = await (await get('/')).text();
    const script = /src="(\/app\/[^"]+\.js)"/.exec(html)![1];
    const js = await get(script);
    expect([js.status, js.headers.get('cache-control'), js.headers.get('x-content-type-options')]).toEqual([200, 'public, max-age=31536000, immutable', 'nosniff']);
    const model = await get('/assets/manifest.street.json');
    expect([model.status, model.headers.get('cache-control'), model.headers.get('x-content-type-options')]).toEqual([200, 'public, max-age=0, must-revalidate', 'nosniff']);
    expect((await get('/assets/manifest.street.json', { headers: { 'if-none-match': model.headers.get('etag')! } })).status).toBe(304);
    const names = readdirSync(new URL('../.cloudflare/output/v1/workers/default/assets/app', import.meta.url));
    expect(names.filter((n) => !/-[\w-]{8}\.(js|css)$/.test(n)), 'a file kept for ever needs a content name').toEqual([]);
  });
  it('the build carries the street\'s own setting and no address or key', () => {
    const dir = new URL('../.cloudflare/output/v1/workers/default/', import.meta.url);
    const app = readdirSync(new URL('assets/app', dir)).map((n) => readFileSync(new URL(`assets/app/${n}`, dir), 'utf8')).join('\n');
    expect(app).toContain('same-origin');
    const all = app + readFileSync(new URL('bundle/index.js', dir), 'utf8') + readFileSync(new URL('worker.config.json', dir), 'utf8');
    expect(all).not.toMatch(/workers\.dev|local-only|account_?id"\s*:/i);
  });
  it('on the internet everything asked for without https is sent on to https, the invite and the owner\'s key included', async () => {
    const plain = (path: string, host: string, more: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<[number, string | undefined, string]> =>
      new Promise((done, fail) => {
        const r = request({ host: s.url.hostname, port: s.url.port, path, method: more.method ?? 'GET', headers: { host, ...more.headers } }, (res) => {
          let text = '';
          res.on('data', (d: Buffer) => (text += d.toString()));
          res.on('end', () => done([res.statusCode ?? 0, res.headers.location, text]));
        });
        r.on('error', fail);
        r.on('upgrade', (res, socket) => {
          socket.destroy();
          done([res.statusCode ?? 0, res.headers.location, 'upgraded']);
        });
        r.end(more.body);
      });
    const host = 'afterlife-street.someone.workers.dev';
    const upgrade = { origin: `http://${host}`, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-protocol': `street.v2, invite.${'A'.repeat(34)}` };
    for (const [path, more] of [['/', {}], ['/owner', {}], ['/healthz', {}], ['/robots.txt', {}], ['/nothing?a=1', {}],
      ['/api/owner/state', { method: 'POST', headers: { origin: `http://${host}`, 'content-type': 'application/json', 'content-length': '2' }, body: '{}' }],
      ['/ws', { headers: upgrade }]] as [string, Parameters<typeof plain>[2]][]) {
      const [status, to, text] = await plain(path, host, more);
      expect([path, status, to], path).toEqual([path, 308, `https://${host}${path}`]);
      expect(text, path).not.toMatch(/<script|"ok"|upgraded/);
    }
    // the test machine itself has no certificate: there it goes on as it is (101: let in, to be told that the invite is made up)
    expect((await plain('/healthz', s.url.host))[0]).toBe(200);
    expect((await plain('/ws', s.url.host, { headers: { ...upgrade, origin: s.url.origin } }))[0]).toBe(101);
    // a name that only looks like this machine is not this machine
    for (const h of ['localhost.evil.example', '127.0.0.1.evil.example']) expect((await plain('/', h))[0], h).toBe(308);
  });
  it('nothing else is served', async () => {
    for (const p of ['/street.html', '/owner.html', '/index.html', '/_headers', '/worker.config.json', '/.dev.vars', '/.env', '/api', '/api/owner', '/app', '/app/none.js', '/assets/../owner.html', '/%2e%2e/worker.config.json', '/Owner', '/owner/', '/ws/']) {
      const res = await get(p);
      expect(res.status, p).toBe(404);
      expect(await res.text(), p).not.toMatch(/INVITE_KEY|<html/);
    }
    expect((await fetch(`${s.url.origin}//owner`)).status).toBe(404);
  });
  it('pages answer GET and HEAD only; health and robots', async () => {
    expect((await get('/', { method: 'POST' })).status).toBe(405);
    const head = await get('/', { method: 'HEAD' });
    expect([head.status, await head.text()]).toEqual([200, '']);
    expect(await (await get('/healthz')).json()).toEqual({ ok: true, v: 2, code: 'local' });
    expect(await (await get('/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n');
  });
});

describe('the setup link', () => {
  it('wrong codes are refused, the right one works once, and only the first browser becomes the owner', async () => {
    for (const code of ['', 'x', null, 5, s.setup.slice(0, -1) + (s.setup.endsWith('A') ? 'B' : 'A'), newSetupCode(Date.now()), `zzzzzz.${s.setup.split('.')[1]}`]) {
      const r = await s.post('claim', { code }, { headers: { 'cf-connecting-ip': newAddress() } });
      expect([r.status, r.body.error], JSON.stringify(code)).toEqual([403, 'This setup link does not work.']);
      expect(r.headers.get('set-cookie')).toBeNull();
    }
    expect((await s.post('state', {})).status).toBe(401);
    await s.own();
    expect((await s.state()).open).toBe(true);
    const again = await s.post('claim', { code: s.setup }, { cookie: '' });
    expect([again.status, again.body.error, again.headers.get('set-cookie')]).toEqual([403, 'This setup link has been used already.', null]);
    expect((await s.post('state', {})).status).toBe(200);
  });
  it('lasts a day, not longer; without one set nobody can become the owner', () => {
    const now = 1_800_000_000_000;
    const code = newSetupCode(now);
    expect(setupCodeWorks(code, code, now)).toBe('ok');
    expect(setupCodeWorks(code, code, now + SETUP_LASTS_MS - 1000)).toBe('ok');
    expect(setupCodeWorks(code, code, now + SETUP_LASTS_MS)).toBe('expired');
    for (const real of [undefined, '', 'x', null]) expect(setupCodeWorks(real, real, now)).toBe('wrong');
  });
  it('an expired one is refused by the running street', async () => {
    const old = await TestStreet.start({ setup: newSetupCode(Date.now() - SETUP_LASTS_MS - 1000) });
    try {
      const r = await old.post('claim', { code: old.setup });
      expect([r.status, r.body.error]).toEqual([403, 'This setup link has expired.']);
    } finally {
      await old.close();
    }
  });
});

describe('the owner\'s sign-in', () => {
  it('the cookie cannot be read by page code, sent over plain HTTP, or sent from another site', async () => {
    const r = await s.post('signin', { key: s.ownerKey }, { cookie: '', headers: { 'cf-connecting-ip': newAddress() } });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toBe(`__Host-street-owner=${s.ownerKey}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000`);
  });
  it('refuses every key but the owner\'s: made up, altered, sealed by another street, an invite, a real seal that is not the owner\'s', async () => {
    const own = await createSealer(s.key, OWNER_KEY);
    const other = await createSealer(randomCode(48), OWNER_KEY);
    const invite = await s.sealedButUnknown();
    const bad = ['', 'x', 'A'.repeat(46), s.ownerKey.slice(0, -1) + (s.ownerKey.endsWith('A') ? 'B' : 'A'), s.ownerKey.toLowerCase(), await other.code(newCodeId(OWNER_KEY)), invite, await own.code(newCodeId(OWNER_KEY)), null, 7, {}];
    for (const key of bad) {
      const r = await s.post('signin', { key }, { cookie: '', headers: { 'cf-connecting-ip': newAddress() } });
      expect([r.status, r.headers.get('set-cookie')], JSON.stringify(key)).toEqual([403, null]);
      const c = await s.post('state', {}, { cookie: `__Host-street-owner=${String(key)}` });
      expect(c.status, `cookie ${JSON.stringify(key)}`).toBe(401);
    }
    expect((await s.post('state', {}, { cookie: `other=1; __Host-street-owner=${s.ownerKey}; x=y` })).status).toBe(200);
  });
  it('commands from another web site are refused, whatever cookie comes with them', async () => {
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: `${s.url.origin}.evil.example` }] as Record<string, string>[]) {
      expect((await s.post('street', { open: false }, { headers })).status, JSON.stringify(headers)).toBe(403);
    }
    // what a plain HTML form on another site could send
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      expect((await s.post('street', { open: false }, { headers: { 'content-type': type } })).status, type).toBe(415);
    }
    expect((await fetch(new URL('/api/owner/state', s.url), { headers: { cookie: s.cookie } })).status).toBe(405);
    expect((await fetch(new URL('/api/owner/state', s.url), { method: 'POST', headers: { cookie: s.cookie, 'content-type': 'application/json' }, body: '{}' })).status, 'no Origin at all').toBe(403);
    expect((await s.state()).open).toBe(true);
  });
  it('bodies that are too long, not JSON or not an object are refused, and nothing unexpected is an error of the street', async () => {
    expect((await s.post('invite', { label: 'x'.repeat(3000) })).status).toBe(413);
    for (const raw of ['', '{', '[]', 'null', '"x"', '1']) expect((await s.post('invite', null, { raw })).status, raw).toBe(400);
    const stream = new Response('{"label":"x"}').body!;
    const chunked = await fetch(new URL('/api/owner/invite', s.url), { method: 'POST', headers: { origin: s.url.origin, 'content-type': 'application/json', cookie: s.cookie }, body: stream, duplex: 'half' } as RequestInit);
    expect(chunked.status, 'a body without a stated length').toBe(413);
    const odd: [string, unknown, number][] = [
      ['nothing', {}, 404], ['constructor', {}, 404], ['__proto__', {}, 404], ['invite', {}, 400], ['invite', { label: 5 }, 400], ['invite', { label: ' \n ' }, 400],
      ['invite/set', {}, 400], ['invite/set', { id: 'x', on: true }, 404], ['invite/set', { id: "' OR 1=1 --", on: false }, 404], ['invite/set', { id: {}, on: false }, 404], ['invite/delete', {}, 404], ['invite/delete', { id: ['a'] }, 404],
      ['street', {}, 400], ['street', { open: 'false' }, 400], ['run', {}, 400], ['run', { on: 1 }, 400], ['run/read', {}, 404], ['run/read', { id: -1 }, 404], ['run/read', { id: '1' }, 404], ['run/delete', { id: 1e99 }, 404],
    ];
    for (const [name, body, status] of odd) expect((await s.post(name, body)).status, `${name} ${JSON.stringify(body)}`).toBe(status);
    expect(s.logged().filter((l) => l.event === 'fault')).toEqual([]);
  });
  it('a new key ends the old one and every other browser at once', async () => {
    const old = { cookie: s.cookie, key: s.ownerKey };
    const r = await s.post('rekey', {});
    expect(r.status).toBe(200);
    s.ownerKey = r.body.key;
    s.cookie = r.headers.get('set-cookie')!.split(';')[0];
    expect((await s.post('state', {}, { cookie: old.cookie })).status).toBe(401);
    expect((await s.post('signin', { key: old.key }, { cookie: '', headers: { 'cf-connecting-ip': newAddress() } })).status).toBe(403);
    expect((await s.state()).open).toBe(true);
    expect((await s.post('claim', { code: s.setup }, { headers: { 'cf-connecting-ip': newAddress() } })).status, 'the setup link stays used').toBe(403);
  });
  it('signing out removes the cookie', async () => {
    expect((await s.post('signout', {})).headers.get('set-cookie')).toMatch(/^__Host-street-owner=; .*Max-Age=0$/);
  });
  it('guessing is slowed down: ten tries a minute from one address, and other addresses are not held up', async () => {
    const address = newAddress();
    const tries: number[] = [];
    for (let i = 0; i < 13; i++) tries.push((await s.post('signin', { key: 'x' }, { cookie: '', headers: { 'cf-connecting-ip': address } })).status);
    expect(tries).toEqual([...Array<number>(10).fill(403), 429, 429, 429]);
    expect((await s.post('signin', { key: s.ownerKey }, { cookie: '', headers: { 'cf-connecting-ip': newAddress() } })).status).toBe(200);
  });
});

describe('getting onto the street', () => {
  it('only an upgrade from the street\'s own page is let through the door', async () => {
    const { code } = await s.invite();
    expect((await get('/ws')).status).toBe(426);
    expect(await s.knock(code, { origin: 'https://evil.example' })).toBe(403);
    expect(await s.knock(code, { origin: null })).toBe(403);
    expect(await s.knock(code, { protocols: [] })).toBe(400);
    expect(await s.knock(code, { protocols: ['chat', `invite.${code}`] })).toBe(400);
    const ok = await s.join(code);
    expect(ok.id).toBeGreaterThan(0);
    expect(ok.ws.protocol, 'the answer names the version and never the invite').toBe('street.v2');
    ok.leave();
  });
  it('a page of another version is told so', async () => {
    const { code } = await s.invite();
    for (const v of ['street.v1', 'street.v3', 'street.v9999']) {
      const p = await s.open(code, { protocols: [v, `invite.${code}`] });
      expect([p.ws.protocol, await p.bye()]).toEqual([v, 'version']);
    }
  });
  it('refuses every invite but a real one: none, made up, altered, sealed by another street, the owner key, sealed but unknown, switched off, deleted', async () => {
    const real = await s.invite('Real');
    const off = await s.invite('Off');
    const gone = await s.invite('Gone');
    await s.ask('invite/set', { id: off.id, on: false });
    await s.ask('invite/delete', { id: gone.id });
    const other = await (await createSealer(randomCode(48), INVITE)).code(real.id);
    const flip = (c: string, i: number): string => c.slice(0, i) + (c[i] === 'A' ? 'B' : 'A') + c.slice(i + 1);
    const bad: [string, string | null][] = [
      ['none', null], ['empty', ''], ['made up', 'A'.repeat(34)], ['first letter', flip(real.code, 0)], ['seal, first letter', flip(real.code, 12)], ['last letter', flip(real.code, 33)],
      ['other letter case', real.code.toUpperCase() === real.code ? real.code.toLowerCase() : real.code.toUpperCase()], ['too long', `${real.code}A`], ['another street', other], ['owner key', s.ownerKey],
      ['sealed but unknown', await s.sealedButUnknown()], ['switched off', off.code], ['deleted', gone.code],
    ];
    for (const [what, code] of bad) {
      const p = await s.open(code);
      expect(await p.bye(), what).toBe('invite');
      expect(await p.until('the line to end', () => p.closed), what).toEqual({ code: 1008, reason: 'invite' });
      expect(p.id, what).toBe(0);
    }
    const ok = await s.join(real.code);
    expect(ok.id).toBeGreaterThan(0);
    ok.leave();
  });
  it('a refused visitor cannot say hello anyway', async () => {
    const p = await s.open('A'.repeat(34));
    p.send({ t: 'hello', v: 2, name: 0, look: {} });
    expect(await p.bye()).toBe('invite');
    expect((await s.state()).players).toBe(0);
  });
  it('made-up invites and made-up cookies never wake the live room; control: a sealed one does', async () => {
    await s.worker.evictDurableObject('Street', { ...ROOM, webSockets: 'close' });
    const from = s.logged().length;
    for (let i = 0; i < 5; i++) expect(await (await s.open(randomCode(25) + 'A')).bye()).toBe('invite');
    expect((await s.post('state', {}, { cookie: `__Host-street-owner=${randomCode(34)}` })).status).toBe(401);
    expect((await get('/healthz')).status).toBe(200);
    expect(s.logged().slice(from).map((l) => l.event)).toEqual([]);
    expect(await (await s.open(await s.sealedButUnknown())).bye()).toBe('invite');
    expect(s.logged().slice(from).map((l) => l.event)).toEqual(['awake']);
  });
  it('one address may knock 60 times a minute; other addresses are not held up', async () => {
    const address = newAddress();
    const all = await Promise.all(Array.from({ length: 64 }, () => s.knock('A'.repeat(34), { address })));
    expect(all.filter((r) => r === 429)).toHaveLength(4);
    expect(typeof (await s.knock('A'.repeat(34)))).toBe('object');
  });
});

describe('the owner\'s switches', () => {
  const gone = async (p: Player, within: number): Promise<string> => {
    const t = performance.now();
    const why = await p.bye();
    expect(performance.now() - t).toBeLessThan(within);
    return why;
  };
  it('switching an invite off sends its visitors away at once and nobody else; switched on again it works', async () => {
    const [a, b] = [await s.invite('A'), await s.invite('B')];
    const [pa, pb] = [await s.join(a.code), await s.join(b.code)];
    const seen = (await s.state()).invites;
    expect([seen.find((i) => i.id === a.id)?.here, seen.find((i) => i.id === b.id)?.here]).toEqual([1, 1]);
    const away = gone(pa, 1000);
    const st = (await s.ask('invite/set', { id: a.id, on: false })) as OwnerState;
    expect(await away).toBe('invite');
    expect(st.invites.find((i) => i.id === a.id)).toMatchObject({ on: false, here: 0 });
    expect((await pb.next('leave')).id).toBe(pa.id);
    expect(pb.closed).toBeNull();
    await s.ask('invite/set', { id: a.id, on: true });
    const back = await s.join(a.code);
    expect(back.id).toBeGreaterThan(0);
    const away2 = gone(back, 1000);
    await s.ask('invite/delete', { id: a.id });
    expect(await away2).toBe('invite');
    pb.leave();
  });
  it('an invite holds two windows; a third takes the place of the oldest', async () => {
    const { id, code } = await s.invite('Two');
    const [one, two] = [await s.join(code), await s.join(code)];
    expect((await s.state()).invites.find((i) => i.id === id)?.here).toBe(2);
    const three = await s.join(code);
    expect(await one.bye()).toBe('replaced');
    expect([two.closed, three.closed]).toEqual([null, null]);
    expect((await s.state()).invites.find((i) => i.id === id)?.here).toBe(2);
    two.leave();
    three.leave();
  });
  it('a window whose line died without a word takes its own old place when it comes back, not that of the other window', async () => {
    const { id, code } = await s.invite('Desk and phone');
    const [desk, phone] = [newWindow(), newWindow()];
    const [one, two] = [await s.join(code, { window: desk }), await s.join(code, { window: phone })];
    two.line.pause(); // nobody tells the street
    const back = await s.join(code, { window: phone });
    expect(back.id).toBeGreaterThan(0);
    expect((await s.state()).invites.find((i) => i.id === id)?.here).toBe(2);
    expect(one.closed).toBeNull();
    two.line.resume();
    expect(await two.bye()).toBe('replaced');
    // control: a page that does not say which window it is counts as one more, and the oldest makes way
    const unnamed = await s.join(code);
    expect(await one.bye()).toBe('replaced');
    expect([back.closed, unnamed.closed]).toEqual([null, null]);
    back.leave();
    unnamed.leave();
  });
  it('a window\'s word means nothing on another invite, and only the word a page makes counts as one', async () => {
    const [a, b] = [(await s.invite('Mine')).code, (await s.invite('Theirs')).code];
    const word = newWindow();
    const mine = await s.join(a, { window: word });
    const theirs = await s.join(b, { window: word });
    const odd = [await s.join(b, { window: 'x' })];
    expect([mine.closed, theirs.closed]).toEqual([null, null]);
    theirs.leave();
    await mine.next('leave');
    odd.push(await s.join(b, { window: 'x' })); // the same word again, but not one of ours: a second window
    await sleep(200);
    expect(odd.map((p) => p.closed)).toEqual([null, null]);
    for (const p of [mine, ...odd]) p.leave();
  });
  it('closing the street empties it and keeps everybody out; open again, the same invites work', async () => {
    const { code } = await s.invite('C');
    const p = await s.join(code);
    const away = gone(p, 1000);
    expect((await s.ask('street', { open: false })) as OwnerState).toMatchObject({ open: false, players: 0 });
    expect(await away).toBe('closed');
    expect(await (await s.open(code)).bye()).toBe('closed');
    await s.ask('street', { open: true });
    const back = await s.join(code);
    expect(back.id).toBeGreaterThan(0);
    back.leave();
  });
  it('a nickname that looks like code is stored and returned as plain text', async () => {
    const label = '<img src=x onerror=alert(1)>"\'; DROP';
    expect((await s.invite(label)).label).toBe(label);
  });
});

describe('after a restart of the room', () => {
  it('invites, switches, the closed street and the owner are as they were; open pages are told to come back', async () => {
    const [on, off] = [await s.invite('Stays'), await s.invite('Stays off')];
    await s.ask('invite/set', { id: off.id, on: false });
    const before = await s.state();
    const p = await s.join(on.code);
    await s.restart();
    const after = await s.state();
    expect(after.invites.map((i) => ({ ...i, here: 0 }))).toEqual(before.invites.map((i) => ({ ...i, here: 0 })));
    await p.until('the old connection to end', () => p.closed);
    const back = await s.join(on.code);
    expect(back.id).toBeGreaterThan(0);
    back.leave();
    await s.ask('street', { open: false });
    await s.restart();
    expect((await s.state()).open).toBe(false);
    expect(await (await s.open(on.code)).bye()).toBe('closed');
    await s.ask('street', { open: true });
  });
});

describe('the room sleeps when nobody is there, which is what keeps it free', () => {
  const sleeps = async (within = 3000): Promise<boolean> =>
    Promise.race([s.worker.evictDurableObject('Street', { ...ROOM, webSockets: 'hibernate' }).then(() => true, () => false), sleep(within).then(() => false)]);
  it('after the last visitor has left, and also when one of them never answers the goodbye', async () => {
    const { code } = await s.invite('Sleep');
    const p = await s.join(code);
    p.leave();
    await sleep(300);
    expect(await sleeps()).toBe(true);
    const rude = await s.join(code);
    rude.line.pause(); // takes nothing in any more, and so never says goodbye back
    await s.ask('street', { open: false });
    await s.ask('street', { open: true });
    await sleep(300);
    expect(await sleeps()).toBe(true);
    expect((await s.state()).players).toBe(0);
    rude.line.resume();
    await rude.until('the connection to end', () => rude.closed);
  });
  it('control: with somebody on the street it does not', async () => {
    const { code } = await s.invite('Awake');
    const p = await s.join(code);
    const stop = p.keepAlive(500);
    expect(await sleeps(2000)).toBe(false);
    stop();
    p.leave();
    await sleep(300);
  });
});

it('the log of all of the above holds events and numbers: no address, invite, nickname, key or code', () => {
  const lines = s.server.getLogs().map((l) => l.message);
  expect(lines.length).toBeGreaterThan(3);
  const all = lines.join('\n');
  for (const secret of [s.ownerKey, s.setup, s.setup.split('.')[1], s.key]) expect(all).not.toContain(secret);
  expect(all).not.toMatch(/\d+\.\d+\.\d+\.\d+|198\.51|203\.0\.113|Stays|invite"/);
  for (const l of s.logged()) expect(['awake', 'claim', 'fault'], JSON.stringify(l)).toContain(l.event);
  expect(s.logged().filter((l) => l.event === 'fault')).toEqual([]);
});
