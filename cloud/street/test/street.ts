/** What every runtime test needs: the BUILT street on Cloudflare's own server software, and players to send at it. */
import { fileURLToPath } from 'node:url';
import { createTestServer, type TestServer } from '@cloudflare/test-server';
import WebSocket from 'ws';
import { defaultAppearance } from '../../../src/shared/appearance';
import { lookOf, parseServerMessage, TOWN_PROTOCOL_VERSION, TOWN_SUBPROTOCOL, type ServerMsg, type StepDir } from '../../../src/shared/townNet/protocol';
import { createSealer, INVITE, INVITE_SUBPROTOCOL_PREFIX, newCodeId, randomCode } from '../../../src/shared/townNet/seal';
import type { InviteView, OwnerCalls, OwnerState } from '../src/api';
import { newSetupCode } from '../src/setup';

export const LOOK = lookOf(defaultAppearance());
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const ROOM = { name: 'mildew-lane' };

/** Every test player comes from an address of its own unless a test says otherwise. Only this local runtime believes the header. */
let addresses = 0;
export const newAddress = (): string => `198.51.${(addresses += 1) >> 8}.${addresses & 255}`;

export class Player {
  readonly got: ServerMsg[] = [];
  /** Messages the page's own reader would refuse. Must stay empty. */
  readonly unreadable: string[] = [];
  closed: { code: number; reason: string } | null = null;
  id = 0;
  private waiting: (() => void)[] = [];
  private seq = 1;
  constructor(readonly ws: WebSocket) {
    ws.on('message', (data, binary) => {
      const m = binary ? null : parseServerMessage(data.toString());
      if (m) this.got.push(m);
      else this.unreadable.push(data.toString().slice(0, 100));
      if (m?.t === 'welcome') this.id = m.id;
      this.wake();
    });
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.wake();
    });
    ws.on('error', () => {});
  }
  private wake(): void {
    for (const w of this.waiting.splice(0)) w();
  }
  /** Wait until something is true, looking after every message. */
  async until<T>(what: string, look: () => T | null | undefined | false, ms = 8000): Promise<T> {
    const end = performance.now() + ms;
    for (;;) {
      const v = look();
      if (v) return v;
      const left = end - performance.now();
      if (left <= 0) throw new Error(`waited ${ms} ms for ${what}; closed: ${JSON.stringify(this.closed)}; last: ${JSON.stringify(this.got.at(-1))?.slice(0, 200)}`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(left, 250));
        this.waiting.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }
  /** The next message of a kind that has not been taken yet. */
  next<K extends ServerMsg['t']>(t: K, ms?: number): Promise<Extract<ServerMsg, { t: K }>> {
    return this.until(`a "${t}"`, () => {
      const i = this.got.findIndex((m) => m.t === t);
      return i < 0 ? null : (this.got.splice(i, 1)[0] as Extract<ServerMsg, { t: K }>);
    }, ms);
  }
  last<K extends ServerMsg['t']>(t: K): Extract<ServerMsg, { t: K }> | undefined {
    return this.got.findLast((m) => m.t === t) as Extract<ServerMsg, { t: K }> | undefined;
  }
  /** How the visit ended: the reason in the goodbye, once the connection is closed too. */
  async bye(ms?: number): Promise<string> {
    const b = await this.next('bye', ms);
    await this.until('the connection to close', () => this.closed, ms);
    return b.reason;
  }
  send(m: unknown): void {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  async hello(name = 0): Promise<this> {
    this.send({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name, look: LOOK });
    await this.until('the welcome', () => this.id > 0 || this.closed);
    return this;
  }
  /** Newest position report received: what a page tells the street it has. */
  get k(): number {
    return this.last('snap')?.k ?? 0;
  }
  walk(dirs: StepDir[]): void {
    this.send({ t: 'in', seq: this.seq, k: this.k, m: dirs });
    this.seq += dirs.length;
  }
  /** Walk like the page does: three steps ten times a second, for `ms`. */
  async stroll(ms: number, dir: (step: number) => StepDir): Promise<void> {
    const from = performance.now();
    for (let sent = 0; performance.now() - from < ms; ) {
      const due = Math.floor((performance.now() - from) / 100) * 3;
      while (sent < due && this.ws.readyState === WebSocket.OPEN) {
        this.walk([dir(sent), dir(sent + 1), dir(sent + 2)]);
        sent += 3;
      }
      await sleep(10);
    }
  }
  where(id: number): [number, number] | null {
    const row = this.last('snap')?.p.find((r) => r[0] === id);
    return row ? [row[1], row[2]] : null;
  }
  leave(): void {
    this.ws.close();
  }
}

export interface JoinOptions {
  origin?: string | null;
  protocols?: string[];
  address?: string;
}

export class TestStreet {
  readonly key = randomCode(48);
  readonly setup: string;
  url!: URL;
  cookie = '';
  ownerKey = '';
  private constructor(readonly server: TestServer, key: string, setup: string) {
    this.key = key;
    this.setup = setup;
  }
  static async start(over: { setup?: string; joins?: number } = {}): Promise<TestStreet> {
    const key = randomCode(48);
    const setup = over.setup ?? newSetupCode(Date.now());
    const server = createTestServer({
      root: fileURLToPath(new URL('..', import.meta.url)),
      remoteBindings: false,
      workers: [{
        projectDir: '.',
        envOverrides: {
          INVITE_KEY: { type: 'text', value: key }, SETUP_CODE: { type: 'text', value: setup },
          ...(over.joins ? { JOIN_LIMIT: { type: 'rate-limit' as const, namespace: '7301', simple: { limit: over.joins, period: 60 as const } } } : {}),
        },
      }],
    });
    const s = new TestStreet(server, key, setup);
    s.url = (await server.listen()).url;
    return s;
  }
  /** What an update does: the server stops, everybody is cut off, and it starts again with what it had stored. */
  async restart(): Promise<void> {
    await this.server.update((o) => o);
    this.url = (await this.server.listen()).url;
  }
  get worker() {
    return this.server.getWorker();
  }
  close(): Promise<void> {
    return this.server.close();
  }

  // ── the owner page's side ──
  async post(name: string, body: unknown, more: { cookie?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<{ status: number; body: any; headers: Headers }> {
    const res = await fetch(new URL(`/api/owner/${name}`, this.url), {
      method: 'POST',
      headers: { origin: this.url.origin, 'content-type': 'application/json', cookie: more.cookie ?? this.cookie, 'cf-connecting-ip': '203.0.113.7', ...more.headers },
      body: more.raw ?? JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* not JSON: the test sees the text */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }
  async own(): Promise<this> {
    const r = await this.post('claim', { code: this.setup });
    if (r.status !== 200) throw new Error(`claim: ${r.status} ${JSON.stringify(r.body)}`);
    this.ownerKey = r.body.key;
    this.cookie = r.headers.get('set-cookie')!.split(';')[0];
    return this;
  }
  async ask<N extends keyof OwnerCalls>(name: N, body: OwnerCalls[N]): Promise<any> {
    const r = await this.post(name, body);
    if (r.status !== 200) throw new Error(`${name}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
  state(): Promise<OwnerState> {
    return this.ask('state', {});
  }
  async invite(label = 'Sam'): Promise<InviteView> {
    const before = new Set((await this.state()).invites.map((i) => i.id));
    const s = (await this.ask('invite', { label })) as OwnerState;
    return s.invites.find((i) => !before.has(i.id))!;
  }
  /** A properly sealed invite that the owner never made. */
  async sealedButUnknown(): Promise<string> {
    return (await createSealer(this.key, INVITE)).code(newCodeId(INVITE));
  }

  // ── a player's side ──
  /** Open a connection. Resolves with the HTTP status when the door does not let it through. */
  knock(code: string | null, o: JoinOptions = {}): Promise<Player | number> {
    return new Promise((resolve, reject) => {
      const protocols = o.protocols ?? [TOWN_SUBPROTOCOL, ...(code === null ? [] : [INVITE_SUBPROTOCOL_PREFIX + code])];
      const ws = new WebSocket(new URL('/ws', this.url).href.replace(/^http/, 'ws'), protocols, {
        headers: { 'cf-connecting-ip': o.address ?? newAddress(), ...(o.origin === null ? {} : { origin: o.origin ?? this.url.origin }) },
      });
      const p = new Player(ws);
      ws.on('open', () => resolve(p));
      ws.on('unexpected-response', (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      ws.on('error', reject);
    });
  }
  async open(code: string | null, o?: JoinOptions): Promise<Player> {
    const p = await this.knock(code, o);
    if (typeof p === 'number') throw new Error(`the door answered ${p}`);
    return p;
  }
  async join(code: string, o?: JoinOptions): Promise<Player> {
    return (await this.open(code, o)).hello();
  }
  /** The lines the street logged itself, newest last. */
  logged(): { event: string; [k: string]: unknown }[] {
    return this.server.getLogs().map((l) => {
      try {
        return JSON.parse(l.message) as { event: string };
      } catch {
        return { event: `not JSON: ${l.message}` };
      }
    });
  }
}
