/**
 * The shared-street page: walk Mildew Lane's street with everybody else who has the page open.
 *
 * Step 1 of ROADMAP.md section 4. No account, nothing typed: the page picks a preset name and a random look, and
 * forgets both when it is closed. Which server it talks to is fixed when the page is built:
 *
 *  - town.html, part of the game's web build: VITE_TOWN_SERVER=wss://host. The development server also accepts
 *    ?server=ws://...
 *  - cloud/street/street.html, the invite-only street: VITE_TOWN_SERVER=same-origin. It connects to the address it
 *    came from and shows its invite; it remembers that invite on this device and nothing else.
 *
 * While the street's owner has a test run on, the page measures how well it runs and reports the numbers listed in
 * src/shared/townNet/report.ts. It says so on screen for as long as it does.
 */
import { createModelLibrary } from '../render/models/index';
import { createCharacterFactory } from '../render/characters/index';
import { createPetLibrary } from '../render/pets/index';
import { createWildlifeLibrary } from '../render/wildlife/index';
import { createRenderer } from '../render/index';
import { ACCESSORIES, BOTTOM_STYLES, EYE_STYLES, HAIR_STYLES, SKIN_TONES, TOP_STYLES } from '../shared/appearance';
import { DEALT_BODY_IDS } from '../shared/cast';
import { TOWN_NAMES, TOWN_SUBPROTOCOL, type TownLook } from '../shared/townNet/protocol';
import { REPORT_EVERY_MS } from '../shared/townNet/report';
import { TOWN_TICK_HZ } from '../shared/townNet/room';
import { INVITE_SUBPROTOCOL_PREFIX, randomCode, WINDOW_BYTES, WINDOW_SUBPROTOCOL_PREFIX } from '../shared/townNet/seal';
import { AutoWalk } from './autowalk';
import { createTownScene, type TownActor } from './scene';
import { connectToTown, isTownServerUrl, SAME_ORIGIN, type TownConnection } from './connection';
import { forgetInvite, takeInvite } from './invite';
import { RunMeter, type PageFacts } from './meter';
import { statusView, type StatusView, type TownAction } from './status';
import './town.css';

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
const colour = (): string => `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;

/** A random look made of the game's own options. Half the time one of the standard cast bodies. */
function randomLook(): TownLook {
  const look: TownLook = {
    height: Math.random(), build: Math.random(), skinTone: Math.floor(Math.random() * SKIN_TONES.length),
    hairStyle: pick(HAIR_STYLES), hairColor: colour(), topStyle: pick(TOP_STYLES), topColor: colour(),
    bottomStyle: pick(BOTTOM_STYLES), bottomColor: colour(), shoeColor: colour(), eyeStyle: pick(EYE_STYLES),
    eyeColor: colour(), accessory: pick(ACCESSORIES), stitches: Math.random() < 0.5,
  };
  if (Math.random() < 0.5) look.body = pick(DEALT_BODY_IDS);
  return look;
}

/** The server a page of the game's own build talks to, or null when none was built in. */
function serverUrl(): string | null {
  const built: unknown = import.meta.env.VITE_TOWN_SERVER;
  if (isTownServerUrl(built)) return built;
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(location.search).get('server');
    if (isTownServerUrl(q)) return q;
  }
  return null;
}

/** Storage can be switched off in a browser; asking for it then throws. */
const storage = (which: 'localStorage' | 'sessionStorage'): Storage | null => {
  try {
    return window[which];
  } catch {
    return null;
  }
};

/** Goes up when the text of the gate (cloud/street/street.html) changes what the visitor agrees to. */
const GATE_KEY = 'street.agreed.v1';
/** The invite-only street says what it is and what it sends, once per device, before anything is loaded or sent. */
function passGate(): Promise<void> {
  const gate = document.getElementById('town-gate');
  const enter = document.getElementById('town-enter');
  const device = storage('localStorage');
  let agreed = false;
  try {
    agreed = device?.getItem(GATE_KEY) === '1';
  } catch {
    /* asked again every time */
  }
  if (!gate || !enter || agreed) return Promise.resolve();
  gate.hidden = false;
  return new Promise((resolve) => {
    enter.addEventListener('click', () => {
      gate.hidden = true;
      try {
        device?.setItem(GATE_KEY, '1');
      } catch {
        /* asked again next time */
      }
      resolve();
    }, { once: true });
  });
}

/** Leaves the street when nobody has touched the page for this long (never during a test run). */
const STILL_AFTER_MS = 15 * 60_000;

const clockText = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

async function main(): Promise<void> {
  const canvas = document.getElementById('town-canvas');
  const panel = document.getElementById('town-panel');
  const statusEl = document.getElementById('town-status');
  const moreEl = document.getElementById('town-more');
  const helpEl = document.getElementById('town-help');
  const labels = document.getElementById('town-labels');
  if (!(canvas instanceof HTMLCanvasElement) || !panel || !statusEl || !moreEl || !(helpEl instanceof HTMLDetailsElement) || !labels) throw new Error('the page is missing its elements');

  const stores = { session: storage('sessionStorage'), device: storage('localStorage') };
  let url = serverUrl();
  let protocols: string[] | undefined;
  if (import.meta.env.VITE_TOWN_SERVER === SAME_ORIGIN) {
    const invite = takeInvite({ hash: location.hash, clearHash: () => history.replaceState(null, '', location.pathname), ...stores });
    // an invite opened in a page that is already here only changes the part after "#", which loads nothing by itself
    addEventListener('hashchange', () => location.reload());
    if (!invite) {
      statusEl.textContent = invite === null ? 'This street is open to invited people only. Open the invite link you were given.' : 'This invite link is not complete. Copy the whole link again, or ask the person who sent it for a new one.';
      document.body.dataset.town = 'noInvite';
      return;
    }
    document.body.dataset.town = 'gate';
    statusEl.textContent = '';
    await passGate();
    url = `${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/ws`;
    protocols = [TOWN_SUBPROTOCOL, INVITE_SUBPROTOCOL_PREFIX + invite, WINDOW_SUBPROTOCOL_PREFIX + randomCode(WINDOW_BYTES)];
  }
  if (!url) {
    statusEl.textContent = 'The shared town is not switched on for this copy of the game.';
    return;
  }
  document.body.dataset.town = 'loading';
  statusEl.textContent = 'Loading the street...';

  const baseUrl = `${import.meta.env.BASE_URL}assets/`;
  const renderer = createRenderer({
    models: createModelLibrary({ baseUrl }),
    characters: createCharacterFactory({ baseUrl }),
    pets: createPetLibrary({ baseUrl }),
    wildlife: createWildlifeLibrary({ baseUrl }),
    assetBaseUrl: baseUrl,
  });
  await renderer.init(canvas, { quality: 'auto', pixelRatio: Math.min(window.devicePixelRatio || 1, 2) });
  const resize = (): void => renderer.resize(canvas.clientWidth, canvas.clientHeight);
  resize();
  addEventListener('resize', resize);

  const scene = createTownScene();
  renderer.attach(scene.sim);
  renderer.setWallMode('up');

  const me = { name: Math.floor(Math.random() * TOWN_NAMES.length), look: randomLook() };
  let dirty = true;

  // ── test runs: the owner switches them on, every page on the street measures itself and says so ──
  const meter = new RunMeter();
  let run = 0;
  let spot = 0;
  let autoWalk: AutoWalk | null = null;
  let reportTimer: ReturnType<typeof setInterval> | null = null;
  const facts = (): PageFacts => {
    const g = renderer.graphicsInfo?.();
    const heap = (performance as { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
    return {
      pullsTotal: conn.core.corrections, stepsTotal: conn.core.stepsWalked, biggestPullTiles: conn.core.takeBiggestPull(),
      memMb: typeof heap === 'number' ? heap / 1048576 : 0,
      kpx: g ? (g.bufferWidth * g.bufferHeight) / 1000 : 0, chip: g?.auto?.gpuKind === 'software' ? 'none' : g?.auto && g.auto.gpuKind !== 'unknown' ? 'used' : 'unknown',
      level: g ? ['low', 'medium', 'high', 'ultra'].indexOf(g.level) + 1 : 0,
      zombies: conn.core.playerCount,
    };
  };
  const runText = make('strong', {});
  const autoBox = make('input', { type: 'checkbox', id: 'town-auto' });
  const runBox = make('div', { id: 'town-run', hidden: true },
    make('p', {}, runText, ' This page measures how well it runs. Nothing about you.'),
    make('label', { className: 'town-check' }, autoBox, 'Walk by itself, nobody is here'));
  panel.append(runBox);
  /** Nobody touches an unattended screen, so the device would switch it off, and a page that cannot be seen leaves the street. */
  let awake: WakeLockSentinel | null = null;
  const stayAwake = async (): Promise<void> => {
    const wanted = (): boolean => autoWalk !== null && document.visibilityState === 'visible';
    // a browser may not have this, or refuse it on a low battery: docs/ONLINE_STREET.md says to switch the screen lock off
    if (wanted() && !awake) awake = (await (navigator.wakeLock as WakeLock | undefined)?.request('screen').catch(() => null)) ?? null;
    if (wanted()) return;
    void awake?.release().catch(() => {});
    awake = null;
  };
  addEventListener('visibilitychange', () => void stayAwake());
  autoBox.addEventListener('change', () => {
    autoWalk = autoBox.checked ? new AutoWalk(scene.area, spot) : null;
    void stayAwake();
  });
  const onRun = (n: number, s: number): void => {
    if (reportTimer) clearInterval(reportTimer);
    reportTimer = null;
    lastTouched = performance.now(); // an unattended screen stays a while after a run, for the next one
    if (n) {
      run = n;
      spot = s;
      if (autoWalk) autoWalk = new AutoWalk(scene.area, spot);
      meter.restart(performance.now(), facts());
      reportTimer = setInterval(() => conn.report(run, meter.take(performance.now(), facts())), REPORT_EVERY_MS);
    } else run = 0;
    runText.textContent = `Test run on, screen ${spot}.`;
    // a lost connection also ends the run for this page; the switch keeps its setting for when it is back
    runBox.hidden = n === 0;
  };

  let lastTouched = performance.now();
  const conn: TownConnection = connectToTown(url, scene.area, me, {
    onChange: () => (dirty = true),
    onConnected: () => meter.connected(),
    onSnap: (now) => meter.update(now),
    onDelay: (ms) => meter.delay(ms),
    onData: (chars) => meter.received(chars),
    onRun,
  }, protocols);
  const onVisibility = (): void => {
    const hidden = document.visibilityState === 'hidden';
    meter.setHidden(hidden, performance.now());
    conn.setHidden(hidden);
  };
  addEventListener('visibilitychange', onVisibility);
  onVisibility();
  /** Somebody is at the page: remember when, and come back if the page had left because nobody was. */
  const touched = (): void => {
    lastTouched = performance.now();
    const s = conn.status();
    if (s.kind === 'away' && s.why === 'still') conn.comeBack();
  };

  // ── the buttons under the status line ──
  const press: Record<TownAction, () => void> = {
    back: () => conn.comeBack(),
    reload: () => location.reload(),
    forget: () => {
      forgetInvite(stores);
      location.reload();
    },
  };
  const actionsEl = make('div', { id: 'town-actions' });
  moreEl.after(actionsEl);
  let actionsShown = '';
  /** New buttons only when they are other ones: a button that somebody is about to press stays where it is. */
  const showActions = (list: StatusView['actions']): void => {
    const now = list.map((a) => a.label).join('|');
    if (now === actionsShown) return;
    actionsShown = now;
    actionsEl.replaceChildren(...list.map((a, i) => {
      const b = make('button', { type: 'button', className: i === 0 ? 'town-button' : 'town-button town-button--second' }, a.label);
      b.addEventListener('click', press[a.id]);
      return b;
    }));
  };

  // ── input: keys, or press and drag anywhere (mouse or touch) ──
  const keys = new Set<string>();
  const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];
  addEventListener('keydown', (e) => {
    touched();
    if (MOVE_KEYS.includes(e.code)) {
      keys.add(e.code);
      e.preventDefault();
    } else if (e.code === 'KeyQ') renderer.rotateCamera(-1);
    else if (e.code === 'KeyE') renderer.rotateCamera(1);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  let drag: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    touched();
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag && e.pointerId === drag.id) {
      drag.x = e.clientX;
      drag.y = e.clientY;
    }
  });
  const endDrag = (e: PointerEvent): void => {
    if (drag && e.pointerId === drag.id) drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => renderer.zoom(e.deltaY < 0 ? 1 : -1), { passive: true });

  /** The direction the player is asking for, in world axes, turned so "up" is away from the camera. */
  const wantedDirection = (): { mx: number; mz: number } => {
    let sx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    let sy = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    if (drag) {
      const dx = drag.x - drag.x0;
      const dy = drag.y0 - drag.y;
      const len = Math.hypot(dx, dy);
      if (len > 12) {
        const k = Math.min(1, len / 80) / len;
        sx = dx * k;
        sy = dy * k;
      }
    }
    const len = Math.hypot(sx, sy);
    if (len < 0.05) return { mx: 0, mz: 0 };
    if (len > 1) {
      sx /= len;
      sy /= len;
    }
    const yaw = renderer.getCamera().yaw;
    // camera sits at (sin yaw, cos yaw) from its target: screen-right is (cos yaw, -sin yaw), away is (-sin yaw, -cos yaw)
    return { mx: sx * Math.cos(yaw) - sy * Math.sin(yaw), mz: -sx * Math.sin(yaw) - sy * Math.cos(yaw) };
  };

  // the help folds away once the player walks, so that it does not lie over the street; opened again, it stays
  const HELP_STEPS = 2 * TOWN_TICK_HZ;
  let helpFolds = true;
  if (matchMedia('(max-height: 24rem)').matches) helpEl.open = helpFolds = false; // a phone on its side has no room for it

  const labelEls = new Map<string, HTMLElement>();
  let following: string | null = null;
  let walking = false;
  let last = performance.now();
  let acc = 0;
  const stepMs = 1000 / TOWN_TICK_HZ;

  const frame = (): void => {
    // one clock for everything: the time a browser hands to a frame can lie before the messages it already delivered
    const now = performance.now();
    meter.frame(now);
    const dt = Math.min(250, now - last);
    last = now;
    acc += dt;
    // fixed steps: one input per server tick, however fast this screen draws
    while (acc >= stepMs) {
      acc -= stepMs;
      if (!conn.core.joined) continue;
      let d = wantedDirection();
      if (d.mx !== 0 || d.mz !== 0) lastTouched = now;
      else if (run && autoWalk) {
        const at = conn.core.self(now)!;
        d = autoWalk.next(at.x, at.z, now);
      }
      if (d.mx !== 0 || d.mz !== 0) {
        conn.step(d.mx, d.mz);
        walking = true;
      } else if (walking) {
        conn.stop();
        walking = false;
      }
    }
    if (helpFolds && conn.core.stepsWalked > HELP_STEPS) helpEl.open = helpFolds = false;
    if (!run && conn.status().kind === 'inTown' && now - lastTouched > STILL_AFTER_MS) conn.leave();

    const self = conn.core.self(now);
    const actors: TownActor[] = [];
    if (self) actors.push({ id: self.id, name: me.name, look: me.look, x: self.x, z: self.z, facing: self.facing, moving: self.moving });
    for (const o of conn.core.others(now)) actors.push(o);
    scene.show(actors, conn.core.day, conn.core.minute);

    const selfAgent = self ? scene.agentId(self.id) : null;
    if (selfAgent !== following) {
      renderer.follow(selfAgent);
      if (selfAgent) renderer.setCamera({ distance: 16, pitch: 0.75 }, true);
      following = selfAgent;
    }
    renderer.frame(1, dt / 1000);

    // name tags from the preset list, placed over each head
    const seen = new Set<string>();
    for (const a of actors) {
      const id = scene.agentId(a.id);
      const at = scene.toScene(a.x, a.z);
      const p = renderer.worldToScreen(at.x, 2.1, at.z);
      let el = labelEls.get(id);
      if (!el) {
        el = document.createElement('div');
        el.className = a.id === self?.id ? 'town-label town-label--me' : 'town-label';
        el.textContent = a.id === self?.id ? `${TOWN_NAMES[a.name]} (you)` : TOWN_NAMES[a.name];
        labels.appendChild(el);
        labelEls.set(id, el);
      }
      seen.add(id);
      el.style.display = p.visible ? '' : 'none';
      el.style.transform = `translate(-50%, -100%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    }
    for (const [id, el] of labelEls) {
      if (!seen.has(id)) {
        el.remove();
        labelEls.delete(id);
      }
    }

    if (dirty || Math.floor(now / 1000) !== Math.floor((now - dt) / 1000)) {
      dirty = false;
      const s = conn.status();
      const view = statusView(s, conn.core.playerCount, now);
      // written only when it changed: a screen reader reads every change out
      if (statusEl.textContent !== view.text) statusEl.textContent = view.text;
      moreEl.textContent = s.kind === 'inTown' ? `Town time ${clockText(conn.core.minute)}.` : view.again;
      showActions(view.actions);
      helpEl.hidden = s.kind !== 'inTown';
      document.body.dataset.town = s.kind;
      document.body.dataset.players = String(conn.core.playerCount);
      document.body.dataset.run = String(run);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  addEventListener('pagehide', () => conn.close());
  // a page the browser kept in memory comes back with its connection closed: start afresh
  addEventListener('pageshow', (e) => e.persisted && location.reload());
  // for the browser tests: read-only facts about what this page shows
  Object.defineProperty(window, '__town', {
    value: Object.freeze({
      self: () => conn.core.self(performance.now()),
      others: () => conn.core.others(performance.now()),
      drawn: () => Object.keys(scene.sim.state.agents),
      corrections: () => conn.core.corrections,
      status: () => conn.status(),
      spot: () => (run ? spot : 0),
    }),
  });
}

main().catch((e: unknown) => {
  console.error('[town]', e);
  document.body.dataset.town = 'broken';
  const el = document.getElementById('town-status');
  if (el) el.textContent = 'The street could not be shown on this device.';
});
