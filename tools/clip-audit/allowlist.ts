/**
 * W-073 clipping gate allow-list: known penetrations the gate accepts, each with its root cause, owner and request.
 * Same pattern as tests/unit/seating (BIG_BACKED / RIGID_CAPE ...): an entry is a documented exception, not a fix.
 *
 * Every accepted penetration of a gate look is ONE row of premiumBaseline.json: this check, in this scenario, on this
 * look, capped at what was measured + 10 % + 3 mm (`maxMm`). So a scenario / body that is clean today fails the gate the
 * day it starts clipping, and a documented exception that gets worse fails too. The rows are measured together on one
 * commit (recordBaseline.ts, admitBaseline.ts; docs/audits/clipping-W073.md §Gate). Below are only the static models
 * and the doorway widths, which have no look.
 * Used by the CI gate (tests/unit/clip-audit/gate*.test.ts) and the CLI exit code (run.ts).
 * Root causes and requests: docs/audits/clipping-W073.md, docs/contract-requests/clipping.md.
 */
import BASELINE from './premiumBaseline.json';
export interface AllowEntry {
  /** Check name ('pen:object', ...) or a prefix ending in '*'. */
  check: string;
  /** Scenario key pattern (tools/clip-audit/scenarios.ts keys). */
  key: RegExp;
  /** Look pattern ('classic@h0.5', ...); omitted = every gate look. */
  look?: RegExp;
  /** Deepest accepted penetration (mm). */
  maxMm: number;
  /** Finding id in docs/audits/clipping-W073.md. */
  finding: string;
  /** Root-cause class: object geometry | slot/anchor data | animation clip | body scale/offset | placement/collision. */
  cause: string;
  owner: string;
  reason: string;
}

interface Cause {
  finding: string;
  cause: string;
  owner: string;
  reason: string;
}

/** Root causes the rows below point at (ids = docs/audits/clipping-W073.md findings). */
export const CAUSES: Record<string, Cause> = {
  social: {
    finding: 'F1b', cause: 'animation clip', owner: 'Astra (clipping.md A13)',
    reason: 'lunging social clips (angry / feral / kiss / hug / dance) reach 0.8–1.0 m ahead on big bodies: more than the render social fit may push partners apart (SOCIAL_PUSH_MAX 0.35 m each); hug arms wrap through the partner',
  },
  work: {
    finding: 'F2b', cause: 'animation clip', owner: 'Astra (clipping.md A7, A8); objects D1 (fridge door)',
    reason: 'floor-mopping clean / deep pickup bend 1.0–1.3 m ahead on wide bodies: more than the render work stand-off (≤ 0.28 m, inside the approach tile) clears; fridge door leaf swings into the user',
  },
  floor: {
    finding: 'F5', cause: 'animation clip / cast retarget', owner: 'Astra (clipping.md A1–A4) + cast-runtime',
    reason: 'crawl drags the feet below the floor, the mourn kneel puts the toes into it, planted feet roll through it, collapse / lying clips sink the trunk on a flat floor',
  },
  self: {
    finding: 'F6', cause: 'animation clip', owner: 'Astra (clipping.md A5, A6)',
    reason: 'hands through the (big cast) head in face-touching gestures; classic forearms hang into the hips in idle / groan; feet cross',
  },
  seat: {
    finding: 'F7', cause: 'animation clip', owner: 'Astra (clipping.md A9–A11, seating.md §4.1) + cast (seating.md §4.3–4.4)',
    reason: 'sit* thigh slope presses the thighs into every cushion; resting forearms inside armrests; head / hands into the PC desk hutch; bear-suit back through the backrest',
  },
  lying: {
    finding: 'F8', cause: 'animation clip / body scale', owner: 'Astra (clipping.md A4) + cast (B3)',
    reason: 'lying / bathing clips: bent knees and hands into coffin / tub / slab sides, big cast heads below the pillow',
  },
  carry: {
    finding: 'F9', cause: 'slot/anchor data (carry anchors)', owner: 'Astra (clipping.md A12) + cast-runtime (B2)',
    reason: 'carry anchors are computed on the classic proportions: book / plate / pizza box / phone end up in the chest, arm or foot of wide cast bodies',
  },
  wall: {
    finding: 'F10', cause: 'body scale / animation clip', owner: 'cast assets (clipping.md B1) + Astra (A7)',
    reason: 'worst case (a zombie working in a 1-tile alcove): wide bodies / floor-bend clips reach past a wall face beside or behind the standing tile',
  },
  static: {
    finding: 'F12', cause: 'object geometry', owner: 'level kits (clipping.md C); objects (D2)',
    reason: 'level-kit models wider than their manifest footprint; armchair back 21 mm over its footprint (inside the 60 mm wall half-thickness; left for the next seating rebuild)',
  },
  door: {
    finding: 'F11', cause: 'body scale / props', owner: 'cast assets (clipping.md B1)',
    reason: 'walking half-width (arms + held props: staff, barbell, suit) wider than the 0.43 m half door opening',
  },
};

/** [cause, check, scenario-key regex source, look regex source ('' = any), maxMm]: models and doorways. */
type Row = [keyof typeof CAUSES, string, string, string, number];
const ROWS: Row[] = [
  // static (tests/unit/clip-audit/gate-static.test.ts): key = object id / body
  ['static', 'static:footprint', '^armchair_tattered$', '', 26],
  ['static', 'static:level-footprint', '^tree_willow$', '', 247],
  ['static', 'static:level-footprint', '^pond_murky$', '', 166],
  ['static', 'static:level-footprint', '^stairs_crypt$', '', 113],
  ['static', 'static:level-footprint', '^board_notice$', '', 54],
  ['static', 'static:level-footprint', '^rack_tools$', '', 25],
  ['static', 'static:level-footprint', '^den_stray_raccoon$', '', 25],
  ['door', 'doorway', '^boss$', '', 625],
  ['door', 'doorway', '^strongman$', '', 665],
  ['door', 'doorway', '^ringmaster$', '', 254],
  ['door', 'doorway', '^fortune$', '', 116],
  ['door', 'doorway', '^mascot$', '', 317],
  ['door', 'doorway', '^tourist$', '', 116],
];

const exact = (value: string): RegExp => new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/** Frozen gate sweep over every gate look. Every row is one measured check/scenario/look, with a margin of 10% + 3 mm.
 * The two newly covered premium contact checks have NO exception. See premiumBaseline.json and
 * docs/desktop-reports/sol-premium-clip-coverage.md for source, asset hashes, measurements and existing defects.
 */
export const RECORDED_ALLOW: AllowEntry[] = BASELINE.rows.map((row) => {
  const [cause, check, key, look, measured, cap] = row;
  if (typeof cause !== 'string' || !Object.hasOwn(CAUSES, cause) || typeof check !== 'string' || !check.startsWith('pen:') ||
      typeof key !== 'string' || typeof look !== 'string' || typeof measured !== 'number' || !Number.isFinite(measured) || measured <= 15 ||
      typeof cap !== 'number' || cap !== Math.ceil(measured * 1.1 + 3)) throw new Error('invalid recorded clip baseline row');
  return { ...CAUSES[cause], check, key: exact(key), look: exact(look), maxMm: cap,
    reason: `${CAUSES[cause].reason}; observed ${measured} mm at ${BASELINE.assetPin}, exact recorded case (source ${BASELINE.source})` };
});

export const LEGACY_ALLOW: AllowEntry[] = ROWS.map(([c, check, key, look, maxMm]) => ({
  ...CAUSES[c], check, key: new RegExp(key), ...(look ? { look: new RegExp(look) } : {}), maxMm,
}));
export const ALLOW: AllowEntry[] = [...RECORDED_ALLOW, ...LEGACY_ALLOW];

/** The allow-list entry covering `check` on scenario `key` for `look` (depth not considered), or null. */
export function allowFor(check: string, key: string, look: string, list: readonly AllowEntry[] = ALLOW): AllowEntry | null {
  for (const a of list) {
    if (a.check !== check && !(a.check.endsWith('*') && check.startsWith(a.check.slice(0, -1)))) continue;
    if (!a.key.test(key)) continue;
    if (a.look && !a.look.test(look)) continue;
    return a;
  }
  return null;
}

/** Penetration check over the FAIL threshold that no allow-list entry covers (or deeper than its maxMm). */
export interface Unallowed {
  key: string;
  look: string;
  check: string;
  mm: number;
}

/**
 * Every penetration FAIL (pen:* checks, verdict FAIL) in `evals` not covered by the allow-list. Drives the CLI exit
 * code (run.ts matrix / summary exit 1 when non-empty unless --report-only) and mirrors the CI gate's rule.
 */
export function unallowedFails(evals: readonly { key: string; look: string; checks: readonly { name: string; value: number; verdict: string }[] }[], list: readonly AllowEntry[] = ALLOW): Unallowed[] {
  const out: Unallowed[] = [];
  for (const e of evals) {
    for (const c of e.checks) {
      if (c.name.startsWith('error') || !Number.isFinite(c.value)) {
        out.push({ key: e.key, look: e.look, check: c.name, mm: c.value });
        continue;
      }
      if (c.verdict !== 'FAIL' || !c.name.startsWith('pen:')) continue;
      const a = allowFor(c.name, e.key, e.look, list);
      if (a && c.value <= a.maxMm) continue;
      out.push({ key: e.key, look: e.look, check: c.name, mm: c.value });
    }
  }
  return out;
}
