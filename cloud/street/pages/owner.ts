/**
 * The owner page: invites, open or closed, who is there, the check, and the test runs. Every question goes to
 * /api/owner/... on the same address (src/index.ts); the sign-in is a cookie this code cannot read.
 *
 * Text only ever goes in through textContent: a nickname is shown as typed, never run.
 */
import { runToCsv } from '../../../src/shared/townNet/report';
import { parseServerMessage, TOWN_SUBPROTOCOL } from '../../../src/shared/townNet/protocol';
import { INVITE, INVITE_SUBPROTOCOL_PREFIX, newCodeId, randomCode } from '../../../src/shared/townNet/seal';
import type { CheckLine, InviteMade, InviteView, KeyAnswer, OwnerCalls, OwnerState, RunDetail } from '../src/api';
import type { RunInfo } from '../src/book';
import { pageRowsOf, resultCards, verdict } from './results';

const must = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`the page is missing #${id}`);
  return e as T;
};
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// ── what the page says and which part of it shows ──

const message = must('message');
const say = (text: string, bad = false): void => {
  message.textContent = text;
  message.classList.toggle('bad', bad);
};
const VIEWS = ['setup', 'key', 'signin', 'main'] as const;
let view: (typeof VIEWS)[number] | null = null;
const show = (v: (typeof VIEWS)[number]): void => {
  view = v;
  for (const id of VIEWS) must(`view-${id}`).hidden = id !== v;
};

// ── asking the street ──

class Refused extends Error {
  constructor(readonly status: number, text: string) {
    super(text);
  }
}
async function ask<A, N extends keyof OwnerCalls = keyof OwnerCalls>(name: N, body: OwnerCalls[N]): Promise<A> {
  let res: Response;
  try {
    res = await fetch(`/api/owner/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new Refused(0, 'The street did not answer. Check your connection and try again.');
  }
  const answer = (await res.json().catch(() => null)) as (A & { error?: string }) | null;
  if (res.ok && answer) return answer;
  throw new Refused(res.status, answer?.error ?? `The street answered with an error (${res.status}). Try again in a minute.`);
}
/** Commands that are waiting for their answer, and how many there have been: see the refresh at the end of this file. */
let running = 0;
let commands = 0;
/** Run what a button asks for: the button waits, and whatever goes wrong is said on the page. */
async function run(button: HTMLButtonElement | null, work: () => Promise<void>): Promise<void> {
  running += 1;
  commands += 1;
  if (button) button.disabled = true;
  try {
    await work();
  } catch (e) {
    if (e instanceof Refused && e.status === 401) {
      show('signin');
      say('You are signed out. Sign in with your owner key.');
    } else say(e instanceof Refused ? e.message : 'Something on this page went wrong. Reload it and try again.', true);
    if (!(e instanceof Refused)) console.error('[owner]', e);
  } finally {
    running -= 1;
    if (button) button.disabled = false;
  }
}
const onClick = (id: string, work: (b: HTMLButtonElement) => Promise<void>): void => {
  const b = must<HTMLButtonElement>(id);
  b.addEventListener('click', () => void run(b, () => work(b)));
};
const onSubmit = (id: string, work: () => Promise<void>): void => {
  const f = must<HTMLFormElement>(id);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    void run(f.querySelector('button'), work);
  });
};
/** Copy a field's text. Without permission to, the text is selected so that it can be copied by hand. */
async function copy(from: HTMLInputElement, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(from.value);
    say(`${what} copied.`);
  } catch {
    from.focus();
    from.select();
    say(`This browser does not allow copying by button. The ${what.toLowerCase()} is selected: copy it with Ctrl+C, or hold it on a phone.`);
  }
}

// ── the parts of the main view ──

const minutes = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

let state: OwnerState | null = null;

const linkOf = (i: InviteView): string => `${location.origin}/#i=${i.code}`;
const linkField = must<HTMLInputElement>('invite-link');
function showLink(i: InviteView): void {
  must('invite-new-text').textContent = `Link for ${i.label}. Send it only to that person.`;
  linkField.value = linkOf(i);
  must('invite-new').hidden = false;
}

interface Row<T> {
  el: HTMLElement;
  update: (item: T) => void;
}
/** Keep one row per item and change it in place, so a refresh never takes the keyboard's place on the page away. */
function rows<T>(list: HTMLElement, key: (item: T) => string, create: (item: T) => Row<T>): (items: readonly T[]) => void {
  const have = new Map<string, Row<T>>();
  return (items) => {
    const keys = new Set(items.map(key));
    for (const [k, r] of have) {
      if (keys.has(k)) continue;
      r.el.remove();
      have.delete(k);
    }
    items.forEach((item, n) => {
      const k = key(item);
      const row = have.get(k) ?? have.set(k, create(item)).get(k)!;
      row.update(item);
      if (list.children[n] !== row.el) list.insertBefore(row.el, list.children[n] ?? null);
    });
  };
}

const showInvites = rows<InviteView>(must('invites'), (i) => i.id, (first) => {
  let i = first;
  const about = make('p', { className: 'small' });
  const button = (text: string, work: () => Promise<void>): HTMLButtonElement => {
    const b = make('button', { type: 'button' }, text);
    b.addEventListener('click', () => void run(b, work));
    return b;
  };
  const link = button('Show the link', async () => {
    showLink(i);
    await copy(linkField, `Link for ${i.label}`);
  });
  const toggle = button('', async () => {
    const on = !i.on;
    draw(await ask<OwnerState>('invite/set', { id: i.id, on }));
    say(on ? `The invite for ${i.label} works again.` : `The invite for ${i.label} is switched off. Nobody can come in with it.`);
  });
  const del = button('Delete', async () => {
    if (!confirm(`Delete the invite for ${i.label}? Its link stops working for good.`)) return;
    draw(await ask<OwnerState>('invite/delete', { id: i.id }));
    say(`The invite for ${i.label} is deleted.`);
  });
  const el = make('li', {}, make('h3', { textContent: first.label }), about, link, toggle, del);
  return {
    el,
    update: (now) => {
      i = now;
      const here = now.here === 0 ? 'Not here now.' : `Here now${now.here > 1 ? ` in ${now.here} windows` : ''}${now.spots.length ? ` (screen ${now.spots.join(' and ')})` : ''}.`;
      about.textContent = `${now.on ? 'On' : 'Switched off'}. ${here}`;
      toggle.textContent = now.on ? 'Switch off' : 'Switch on';
      for (const [b, what] of [[link, 'Show the link'], [toggle, toggle.textContent], [del, 'Delete']] as const) b.setAttribute('aria-label', `${what}: ${now.label}`);
    },
  };
});

const mark = (ok: boolean): HTMLElement => make('span', { className: `mark ${ok ? 'ok' : 'bad'}` }, ok ? 'OK' : 'Problem');

const showRuns = rows<RunInfo>(must('runs'), (r) => String(r.id), (first) => {
  let r = first;
  const about = make('p', { className: 'small' });
  const results = make('div', { hidden: true });
  const button = (text: string, work: () => Promise<void>): HTMLButtonElement => {
    const b = make('button', { type: 'button' }, text);
    label(b, text);
    b.addEventListener('click', () => void run(b, work));
    return b;
  };
  const label = (b: HTMLButtonElement, text: string): void => {
    b.textContent = text;
    b.setAttribute('aria-label', `${text}: run ${first.id}`);
  };
  const read = (): Promise<RunDetail> => ask<RunDetail>('run/read', { id: r.id });
  const fold = (away: boolean): void => {
    results.hidden = away;
    label(open, away ? 'Show the results' : 'Hide the results');
    open.setAttribute('aria-expanded', String(!away));
  };
  const open = button('Show the results', async () => {
    if (!results.hidden) return fold(true);
    const d = await read();
    const cards = resultCards(d.run, d.rows);
    const v = verdict(cards);
    results.replaceChildren(
      make('p', {}, ...(v.ok === null ? [] : [mark(v.ok), ' ']), v.text),
      make('ul', { className: 'cards' }, ...cards.map((c) => make('li', {}, make('h3', { textContent: c.title }),
        make('dl', {}, ...c.lines.flatMap((l) => [
          make('dt', { textContent: l.label }),
          make('dd', {}, l.value, ...(l.target ? [make('span', { className: 'small' }, ` (target: ${l.target}) `)] : []), ...(l.ok === null ? [] : [mark(l.ok)])),
        ]))))),
    );
    fold(false);
  });
  open.setAttribute('aria-expanded', 'false');
  const save = button('Download the numbers', async () => {
    const d = await read();
    const url = URL.createObjectURL(new Blob([runToCsv(pageRowsOf(d.rows), d.rows.map((x) => ({ at: x.at, d: x.street })))], { type: 'text/csv' }));
    make('a', { href: url, download: `street-run-${r.id}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  const del = button('Delete', async () => {
    if (!confirm(`Delete test run ${r.id} and its numbers?`)) return;
    draw(await ask<OwnerState>('run/delete', { id: r.id }));
    say(`Test run ${r.id} is deleted.`);
  });
  return {
    el: make('li', {}, make('h3', { textContent: `Run ${first.id}` }), about, open, save, del, results),
    update: (now) => {
      r = now;
      const on = now.ended === null;
      about.textContent = `${when.format(now.started)}, ${on ? 'still on' : minutes(now.ended! - now.started)}, ${count(now.screens, 'screen')}.`;
      del.hidden = on;
    },
  };
});

function draw(s: OwnerState): void {
  state = s;
  must('street-state').textContent = s.open
    ? `Open. ${s.players === 0 ? 'Nobody is there now' : `${count(s.players, 'zombie')} there now`}, ${s.capacity} fit.`
    : 'Closed. Nobody can come in, whatever invite they have.';
  must('street-toggle').textContent = s.open ? 'Close the street' : 'Open the street';
  showInvites(s.invites);
  must('invites-none').hidden = s.invites.length > 0;
  // a link that was just switched off or deleted is not offered any longer
  if (!s.invites.some((i) => i.on && linkOf(i) === linkField.value)) must('invite-new').hidden = true;
  must('run-state').textContent = s.run
    ? `Run ${s.run.id} is on: ${count(s.run.screens, 'screen')} so far. It switches itself off in ${minutes(s.runLeft)}.`
    : 'No run is on.';
  must('run-toggle').textContent = s.run ? 'Stop the run' : 'Start a test run';
  showRuns(s.runs);
}

async function refresh(): Promise<void> {
  const s = await ask<OwnerState>('state', {});
  if (view !== 'main') show('main');
  draw(s);
}
function showKey(a: KeyAnswer): void {
  must<HTMLInputElement>('key-text').value = a.key;
  show('key');
}

// ── buttons ──

let setupCode = '';
onClick('claim', async () => {
  const a = await ask<KeyAnswer>('claim', { code: setupCode }).catch(async (e: unknown) => {
    // the link was used before: this may still be the owner's browser
    if (e instanceof Refused && e.status === 403) {
      await refresh().catch(() => show('signin'));
      if (view === 'main') throw new Refused(403, `${e.message} You are signed in already.`);
    }
    throw e;
  });
  setupCode = '';
  showKey(a);
  say('The street is yours.');
});
onClick('key-copy', () => copy(must<HTMLInputElement>('key-text'), 'Key'));
onClick('key-done', async () => {
  must<HTMLInputElement>('key-text').value = '';
  say('');
  await refresh();
});
onSubmit('signin', async () => {
  const field = must<HTMLInputElement>('signin-key');
  await ask('signin', { key: field.value.trim() });
  field.value = '';
  say('');
  await refresh();
});
onClick('street-toggle', async () => {
  const open = !state?.open;
  draw(await ask<OwnerState>('street', { open }));
  say(open ? 'The street is open.' : 'The street is closed. Everybody who was there has left.');
});
onSubmit('invite-form', async () => {
  const field = must<HTMLInputElement>('invite-label');
  const s = await ask<InviteMade>('invite', { label: field.value });
  draw(s);
  field.value = '';
  const made = s.invites.find((i) => i.id === s.made);
  if (made) showLink(made);
  say(made ? `The invite for ${made.label} is ready.` : 'The invite is ready.');
});
onClick('invite-copy', () => copy(linkField, 'Link'));

/** The part of the check that only a real browser can do: reach the live room from here, with an invite nobody made. */
function knockWithMadeUpInvite(): Promise<CheckLine> {
  return new Promise((resolve) => {
    const from = performance.now();
    let why = '';
    const ws = new WebSocket(`${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/ws`, [TOWN_SUBPROTOCOL, INVITE_SUBPROTOCOL_PREFIX + newCodeId(INVITE) + randomCode(16)]);
    const done = (detail: string): void => {
      clearTimeout(timer);
      ws.close();
      resolve({ name: 'This browser reaches the street, and is refused with a made-up invite', ok: why === 'invite', detail });
    };
    const timer = setTimeout(() => done('no answer within 10 seconds'), 10_000);
    ws.onmessage = (e) => {
      const m = parseServerMessage(e.data);
      if (m?.t === 'bye') why = m.reason;
    };
    ws.onclose = () => done(why ? `answered in ${Math.round(performance.now() - from)} ms` : 'the connection was not allowed. A company network or a browser add-on can block it');
  });
}
onClick('check', async () => {
  const list = must('check-lines');
  list.replaceChildren();
  say('Checking. This takes about five seconds.');
  const [own, street] = await Promise.all([knockWithMadeUpInvite(), ask<CheckLine[]>('check', {})]);
  const lines = [own, ...street];
  list.replaceChildren(...lines.map((l) => make('li', {}, mark(l.ok), ` ${l.name}${l.detail ? ` (${l.detail})` : ''}`)));
  const bad = lines.filter((l) => !l.ok).length;
  say(bad === 0 ? `All ${lines.length} checks passed.` : `${bad} of ${lines.length} checks found a problem.`, bad > 0);
});
onClick('run-toggle', async () => {
  const on = !state?.run;
  const s = await ask<OwnerState>('run', { on });
  draw(s);
  say(on ? `Run ${s.run?.id ?? ''} is on.` : 'The run is off. Its results are below.');
});
onClick('rekey', async () => {
  if (!confirm('Make a new owner key? The old key and every other signed-in browser stop working.')) return;
  showKey(await ask<KeyAnswer>('rekey', {}));
  say('Your old key does not work any more.');
});
onClick('signout', async () => {
  await ask('signout', {});
  show('signin');
  say('You are signed out.');
});

// ── start, and keep the page fresh while somebody looks at it ──

let touchedAt = performance.now();
for (const t of ['pointerdown', 'keydown'] as const) addEventListener(t, () => (touchedAt = performance.now()), { passive: true });
setInterval(() => {
  if (running > 0 || view !== 'main' || document.visibilityState !== 'visible') return;
  if (!state?.run && performance.now() - touchedAt > 5 * 60_000) return;
  const asked = commands;
  const still = (): boolean => asked === commands; // an answer that a command has overtaken is old news, or about an old key
  void ask<OwnerState>('state', {}).then((s) => still() && draw(s), (e: unknown) => void (still() && run(null, () => Promise.reject(e))));
}, 10_000);

const setup = /^#setup=([\w.-]{1,100})$/.exec(location.hash);
if (location.hash) history.replaceState(null, '', location.pathname);
if (setup) {
  setupCode = setup[1];
  show('setup');
} else {
  void refresh().catch((e: unknown) => {
    show('signin');
    if (!(e instanceof Refused && e.status === 401)) say(e instanceof Refused ? e.message : 'This page could not start. Reload it.', true);
  });
}
