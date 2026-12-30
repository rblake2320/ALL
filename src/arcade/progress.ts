/**
 * What a profile earns by fighting (docs/ARCADE_FIGHT.md): experience, a level, and one stat point per level. Kept on
 * the device next to the settings, never in a home's save. Fixed rule 5: nothing here can be bought, and nothing outside
 * a finished fight adds to it.
 */
import type { Level } from './ai';
import { BOSS_IDS, BOSSES, type BossId } from './bosses';
import { abilitiesAt, CLASSES, isSignature, type FightClass, type Signature } from './kit';
import { cleanStats, isFightPower, STAT_MAX, STATS, type FightPower, type Stat, type StatPoints } from './powers';

export const MAX_LEVEL = 20;
export interface ArcadeProgress {
  v: 1;
  xp: number;
  points: StatPoints;
  /** Last chosen power; null = the one the fighter's own build or body suggests. */
  power: FightPower | null;
  /** Chosen class; null = the one that goes with the power. */
  cls: FightClass | null;
  /** Special powers the player gave to the plain body and to their own characters. */
  signatures: Readonly<Record<string, Signature>>;
  /** Bosses beaten, in order. */
  bosses: readonly BossId[];
  blood: boolean;
  /** Extreme violence: off until the player turns it on. Picture only, like blood. */
  extreme: boolean;
}
export type MatchResult = 'won' | 'lost' | 'draw';

/** Experience to go from `level` to the next one. */
export const xpFor = (level: number): number => 80 + 40 * level;
export const MAX_XP = Array.from({ length: MAX_LEVEL - 1 }, (_, i) => xpFor(i + 1)).reduce((a, b) => a + b, 0);
const WIN: Readonly<Record<Level, number>> = { easy: 60, normal: 110, hard: 180 };

export function levelOf(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let into = Math.max(0, xp);
  while (level < MAX_LEVEL && into >= xpFor(level)) into -= xpFor(level++);
  return level >= MAX_LEVEL ? { level, into: 0, need: 0 } : { level, into, need: xpFor(level) };
}
export const spent = (p: StatPoints): number => STATS.reduce((n, k) => n + p[k], 0);
export const freePoints = (p: ArcadeProgress): number => Math.max(0, levelOf(p.xp).level - 1 - spent(p.points));
/** A lost fight still teaches something. */
export const xpGain = (level: Level, result: MatchResult): number => Math.round(WIN[level] * (result === 'won' ? 1 : result === 'draw' ? 0.6 : 0.35));

/** Bodies whose special power is the player's to choose: the plain one and characters they brought. */
export const canChooseSignature = (body: string): boolean => body === 'classic' || /^own-[a-z0-9]{1,80}$/.test(body);
const MAX_CHOSEN = 64;
function cleanSignatures(v: unknown): Record<string, Signature> {
  const out: Record<string, Signature> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, s] of Object.entries(v).slice(0, 1000)) if (Object.keys(out).length < MAX_CHOSEN && canChooseSignature(k) && isSignature(s)) out[k] = s;
  return out;
}
export function chooseSignature(p: ArcadeProgress, body: string, s: Signature): ArcadeProgress {
  if (!canChooseSignature(body) || !isSignature(s)) return p;
  const rest = Object.entries(p.signatures).filter(([k]) => k !== body).slice(-(MAX_CHOSEN - 1));
  return { ...p, signatures: Object.fromEntries([...rest, [body, s]]) };
}

/** Anything read from storage to a legal progress: no more points than the experience gives. */
export function cleanProgress(raw: unknown): ArcadeProgress {
  const own = (k: string): unknown => (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, k) ? (raw as Record<string, unknown>)[k] : undefined);
  const x = own('xp');
  const xp = typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(MAX_XP, Math.trunc(x))) : 0;
  let points = cleanStats(own('points'));
  if (spent(points) > levelOf(xp).level - 1) points = cleanStats(null);
  const power = own('power');
  const cls = own('cls');
  const won = own('bosses');
  // beaten in order: a list with a gap counts up to the gap
  let n = 0;
  while (Array.isArray(won) && n < BOSS_IDS.length && won.includes(BOSS_IDS[n])) n++;
  return { v: 1, xp, points, power: isFightPower(power) ? power : null, cls: CLASSES.find((c) => c === cls) ?? null, signatures: cleanSignatures(own('signatures')), bosses: BOSS_IDS.slice(0, n), blood: own('blood') !== false, extreme: own('extreme') === true };
}

export function award(p: ArcadeProgress, level: Level, result: MatchResult): ArcadeProgress {
  return { ...p, xp: Math.min(MAX_XP, p.xp + xpGain(level, result)) };
}
/** What a boss pays: all of it for the first win, 40% again after that, 25% for trying. */
export function bossXp(p: ArcadeProgress, id: BossId, result: MatchResult): number {
  return Math.round(BOSSES[id].xp * (result !== 'won' ? 0.25 : p.bosses.includes(id) ? 0.4 : 1));
}
export function awardBoss(p: ArcadeProgress, id: BossId, result: MatchResult): ArcadeProgress {
  const next = BOSS_IDS[p.bosses.length] === id && result === 'won' ? [...p.bosses, id] : p.bosses;
  return { ...p, xp: Math.min(MAX_XP, p.xp + bossXp(p, id, result)), bosses: next };
}
export function spendPoint(p: ArcadeProgress, stat: Stat): ArcadeProgress {
  if (!STATS.includes(stat) || freePoints(p) < 1 || p.points[stat] >= STAT_MAX) return p;
  return { ...p, points: { ...p.points, [stat]: p.points[stat] + 1 } };
}
export const resetPoints = (p: ArcadeProgress): ArcadeProgress => ({ ...p, points: cleanStats(null) });

/** Class abilities the computer has: none on Easy, half on Normal, as many as the player on Hard. */
export const rivalAbilities = (p: ArcadeProgress, level: Level): number => Math.floor(abilitiesAt(levelOf(p.xp).level) * (level === 'hard' ? 1 : level === 'normal' ? 0.5 : 0));
/** The computer grows with the player: Easy never does, Normal half as fast, Hard fully. Its points are spread evenly. */
export function rivalPoints(p: ArcadeProgress, level: Level): StatPoints {
  const n = Math.floor(spent(p.points) * (level === 'hard' ? 1 : level === 'normal' ? 0.5 : 0));
  const each = Math.floor(n / 3);
  return cleanStats({ might: each + (n % 3 > 0 ? 1 : 0), grit: each + (n % 3 > 1 ? 1 : 0), spirit: each });
}
