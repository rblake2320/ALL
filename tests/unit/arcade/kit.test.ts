/**
 * Classes, special powers and bosses. Proves: nobody can bring a number into a fight, whatever they store or send;
 * points and class together stay inside the limit; every one of the 90 special powers works, can be blocked, never
 * pays for itself and none is a sure winner; every ability does what its text says; boss strength is only ever on the
 * computer's side.
 */
import { describe, expect, it } from 'vitest';
import { aiButtons, createAi, LEVELS } from '../../../src/arcade/ai';
import { BOSS_IDS, BOSSES, bossOpen } from '../../../src/arcade/bosses';
import { costOf, createFight, step, type FightEvent, type FightOptions, type FightState } from '../../../src/arcade/engine';
import { BEAST_BODY_IDS } from '../../../src/shared/beastBodies';
import { ABILITY_LEVELS, abilitiesAt, BODY_SIGNATURES, CLASS_NUMBERS as CN, CLASSES, cleanKit, LIMITS, signatureMove, signatureParts, SIGNATURES, type FightClass, type Signature } from '../../../src/arcade/kit';
import { BTN, MOVES, RULES } from '../../../src/arcade/moves';
import { FIGHT_POWERS, POWERS, type FightPower } from '../../../src/arcade/powers';
import { award, awardBoss, bossXp, canChooseSignature, chooseSignature, cleanProgress, MAX_XP, rivalAbilities, type ArcadeProgress } from '../../../src/arcade/progress';
import { SCULPTED_BODY_IDS } from '../../../src/shared/cast';
import { ROLE_IDS } from '../../../src/shared/zombieBuild';
import { bodyFighter, bodySignature, bossFighter } from '../../../src/ui/arcade/fighters';
import { signatureName } from '../../../src/ui/arcade/PowerPanel';
import { t } from '../../../src/i18n';

const SPECIAL = BTN.block | BTN.power;
const FULL = { might: 10, grit: 9, spirit: 0 };
function ready(gap: number, o: FightOptions = {}): FightState {
  const s = createFight(o);
  while (s.phase === 'intro') step(s, 0, 0);
  s.fighters[0].x = -gap / 2;
  s.fighters[1].x = gap / 2;
  return s;
}
function run(s: FightState, n: number, a: (i: number) => number, b: (i: number) => number = () => 0): FightEvent[] {
  const out: FightEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...step(s, a(i), b(i)));
  return out;
}
const range = (sig: Signature): number => {
  const m = signatureMove(sig);
  return m.shot ? Math.max(700, m.shot.speed > 0 ? 2000 : m.shot.ahead) : 850;
};
function special(sig: Signature, o: FightOptions = {}, foe: (i: number) => number = () => 0, frames = 130) {
  const s = ready(range(sig), { kits: [{ signature: sig }, null], ...o });
  s.fighters[0].meter = signatureMove(sig).cost;
  const before = s.fighters[1].health;
  const events = run(s, frames, (i) => (i < 3 ? SPECIAL : 0), foe);
  return { s, events, lost: before - s.fighters[1].health };
}
const kit = (cls: FightClass, open: number, signature: Signature = 'bolt-plain-even') => ({ cls, open, signature });

/** The computer against itself; both seats, so a seat can never decide it. Share of fights won by `a`. */
function share(a: unknown, b: unknown, i: number): number {
  const p = FIGHT_POWERS[i % 6];
  const q = FIGHT_POWERS[(i * 5 + 1 + Math.trunc(i / 6)) % 6];
  const one = (kits: [unknown, unknown], powers: [FightPower, FightPower]): number => {
    const s = createFight({ seed: i + 1, powers, kits });
    const [x, y] = [createAi('hard', i * 7 + 1), createAi('hard', i * 13 + 5)];
    while (s.phase !== 'matchEnd') step(s, aiButtons(x, s, 0), aiButtons(y, s, 1));
    return s.winner === 0 ? 1 : s.winner === 1 ? 0 : 0.5;
  };
  return (one([a, b], [p, q]) + 1 - one([b, a], [q, p])) / 2;
}

describe('nobody brings a number into a fight', () => {
  const evil = {
    damage: 99999, health: 1e9, maxHealth: 1e9, meter: 1e9, cost: 0, startup: 0, signatureMove: { damage: 5000 }, boss: 'crimson', shield: 9999, fury: 9999, rallied: false,
    __proto__: { cls: 'wall', open: 3 },
  };
  it('a kit is one of the known words and a whole number from 0 to 3; everything else becomes nothing', () => {
    for (const v of [null, undefined, 1, 'x', [], () => 1, evil, { cls: 'god', open: 99, signature: 'nuke-plain-even' }, { signature: 'bolt-plain-even-heavy' }, { signature: ['bolt-plain-even'] }, { signature: 'constructor' }, { signature: '__proto__' }]) {
      const k = cleanKit(v);
      expect(k.cls).toBeNull();
      expect(k.signature).toBeNull();
      expect(k.open).toBeLessThanOrEqual(3);
    }
    for (const [v, n] of [[99, 3], [-5, 0], [2.9, 2], [NaN, 0], [Infinity, 0], ['3', 0], [null, 0]] as const) expect(cleanKit({ cls: 'wall', open: v }).open).toBe(n);
  });
  it('a creator’s character with numbers packed around a legal kit fights exactly like the plain kit', () => {
    const clean = kit('bruiser', 3, 'rush-plain-heavy');
    const play = (k: unknown, extra: object = {}) => {
      const s = createFight({ seed: 5, powers: ['bone', 'bog'], stats: [FULL, FULL], kits: [k, k], ...extra });
      const [a, b] = [createAi('hard', 3), createAi('hard', 4)];
      for (let i = 0; i < 2500; i++) step(s, aiButtons(a, s, 0), aiButtons(b, s, 1));
      return JSON.stringify(s);
    };
    expect(play({ ...evil, ...clean })).toBe(play(clean));
    expect(play(clean, { boss: 'strongman ' })).toBe(play(clean));
    expect(play(clean, { boss: { id: 'crimson', health: 900 } })).toBe(play(clean));
  });
  it('the table of moves cannot be written to', () => {
    expect(() => { (signatureMove('bolt-plain-even') as { damage: number }).damage = 9999; }).toThrow();
  });
  it('whatever is earned and chosen together adds at most 20% damage and 20% health', () => {
    const base = ready(700).fighters[1].maxHealth;
    for (const cls of CLASSES) for (const might of [0, 5, 10]) {
      const hit = (o: FightOptions) => {
        const s = ready(700, o);
        s.fighters[0].health = 100; // cornered as well
        s.fighters[0].shield = 0;
        const was = s.fighters[1].health;
        run(s, 40, (i) => (i < 3 ? BTN.heavy : 0));
        return was - s.fighters[1].health;
      };
      const plain = hit({});
      const built = hit({ kits: [kit(cls, 3), null], stats: [{ might, grit: 0, spirit: 0 }, null] });
      expect(plain).toBeGreaterThan(0);
      expect(built).toBeLessThanOrEqual((plain * (100 + LIMITS.damage)) / 100);
      expect(createFight({ kits: [kit(cls, 3), null], stats: [{ might: 0, grit: 10, spirit: 0 }, null] }).fighters[0].maxHealth).toBeLessThanOrEqual((base * (100 + LIMITS.health)) / 100);
    }
    // more than the sheet allows changes nothing either
    expect(createFight({ stats: [{ might: 999, grit: 999, spirit: 999 }, null] }).fighters[0].maxHealth).toBeLessThanOrEqual(base * 1.2);
  });
  it('no build takes a fresh fighter down in one go: a full string into the special, at full strength, leaves over half', () => {
    let worst = 0;
    for (const sig of SIGNATURES) {
      const s = ready(700, { kits: [kit('bruiser', 3, sig), null], stats: [FULL, null] });
      s.fighters[0].meter = 900;
      const full = s.fighters[1].health;
      run(s, 200, (i) => (i < 60 ? (i % 6 < 3 ? BTN.punch : 0) : i < 64 ? SPECIAL : 0));
      worst = Math.max(worst, (full - s.fighters[1].health) / full);
    }
    expect(worst).toBeGreaterThan(0.1);
    expect(worst).toBeLessThan(0.5);
  });
});

describe('special powers', () => {
  it('one each: every body of the game has its own, and it is named', () => {
    const bodies = ['classic', ...SCULPTED_BODY_IDS, ...BEAST_BODY_IDS];
    expect(Object.keys(BODY_SIGNATURES).sort()).toEqual([...bodies].sort());
    expect(new Set(Object.values(BODY_SIGNATURES)).size).toBe(bodies.length);
    const names = bodies.map((b) => signatureName(b, bodySignature(b)));
    expect(new Set(names).size).toBe(bodies.length);
    for (const n of names) expect(n).not.toMatch(/arcade\./);
    for (const s of SIGNATURES) expect(signatureName('classic', s)).not.toMatch(/arcade\./);
    for (const b of ['own-abc', 'constructor', '__proto__', '']) expect(SIGNATURES).toContain(bodySignature(b));
  });
  it('all 90 land at their distance and do what their words say; blocked, they never end a round', () => {
    expect(SIGNATURES).toHaveLength(90);
    for (const sig of SIGNATURES) {
      const { effect } = signatureParts(sig);
      let [poisoned, slowed, up] = [0, 0, 0];
      const s = ready(range(sig), { kits: [{ signature: sig }, null] });
      s.fighters[0].meter = signatureMove(sig).cost;
      s.fighters[0].health = 500;
      const was = s.fighters[1].health;
      for (let i = 0; i < 130; i++) {
        step(s, i < 3 ? SPECIAL : 0, 0);
        const d = s.fighters[1];
        [poisoned, slowed, up] = [Math.max(poisoned, d.poison), Math.max(slowed, d.slow), Math.max(up, d.y)];
      }
      expect(was - s.fighters[1].health, sig).toBeGreaterThan(20);
      expect(was - s.fighters[1].health, sig).toBeLessThan(200);
      expect(poisoned > 0, sig).toBe(effect === 'poison');
      expect(slowed > 0, sig).toBe(effect === 'slow');
      expect(s.fighters[0].health > 500, sig).toBe(effect === 'drain');
      if (effect === 'launch') expect(up, sig).toBeGreaterThan(300);
      // the same power against a held block, with one point of health left
      const g = ready(range(sig), { kits: [{ signature: sig }, null] });
      g.fighters[0].meter = signatureMove(sig).cost;
      g.fighters[1].health = 1;
      const seen = run(g, 130, (i) => (i < 3 ? SPECIAL : 0), () => BTN.block);
      expect(seen.some((e) => e.type === 'block'), sig).toBe(true);
      expect(g.fighters[1].health, sig).toBe(1);
    }
  });
  it('costs its price, and landing it never fills the bar enough for the next one', () => {
    for (const cls of [null, ...CLASSES]) for (const sig of SIGNATURES) {
      const s = ready(range(sig), { kits: [{ cls, open: 3, signature: sig }, null], stats: [{ might: 0, grit: 0, spirit: 10 }, null] });
      const price = costOf(s.fighters[0], 'signature');
      expect(price).toBe(cls === 'wrangler' ? signatureMove(sig).cost - CN.discount : signatureMove(sig).cost);
      s.fighters[0].meter = price;
      run(s, 130, (i) => (i < 3 ? SPECIAL : 0));
      expect(s.fighters[0].meter, `${cls} ${sig}`).toBeLessThan(price * 0.6);
      s.fighters[0].meter = price - 1;
      expect(run(s, 6, () => SPECIAL).some((e) => e.type === 'swing')).toBe(false);
    }
  });
  it('Block and Power is the special; Power alone, Duck and Power and a full bar stay what they were', () => {
    const which = (buttons: number, meter: number, signature: unknown = 'bolt-plain-even') => {
      const s = ready(3000, { powers: ['voltage', 'bone'], kits: [{ signature }, null] });
      s.fighters[0].meter = meter;
      const e = run(s, 6, () => buttons).find((x) => x.type === 'swing');
      return e?.type === 'swing' ? e.move : null;
    };
    expect(which(SPECIAL, 1000)).toBe('signature');
    expect(which(BTN.power, 999)).toBe('first');
    expect(which(BTN.power, 1000)).toBe('super');
    expect(which(BTN.power | BTN.down, 999)).toBe('second');
    expect(which(SPECIAL, 1000, null)).toBe('super'); // without one, Power is just Power
  });
  it('no word is a sure winner: shapes, effects and speeds each win 35 to 65% against the field', () => {
    const won = new Map<string, [number, number]>();
    SIGNATURES.forEach((sig, j) => {
      for (let i = 0; i < 4; i++) {
        const w = share({ signature: sig }, { signature: SIGNATURES[(j * 37 + i * 23 + 11) % 90] }, j * 4 + i);
        for (const word of sig.split('-')) {
          const [a, n] = won.get(word) ?? [0, 0];
          won.set(word, [a + w, n + 1]);
        }
      }
    });
    expect(won.size).toBe(14);
    for (const [word, [a, n]] of won) {
      expect(a / n, word).toBeGreaterThan(0.35);
      expect(a / n, word).toBeLessThan(0.65);
    }
  }, 120_000);
});

describe('classes', () => {
  it('are the roles of Create-a-Zombie, with three named abilities that open at 3, 8 and 14', () => {
    expect([...CLASSES]).toEqual([...ROLE_IDS]);
    for (const c of CLASSES) for (const i of [1, 2, 3]) for (const k of [`arcade.ab.${c}.${i}`, `arcade.ab.${c}.${i}.text`]) expect(t(k)).not.toBe(k);
    expect([...ABILITY_LEVELS].map((l) => [abilitiesAt(l - 1), abilitiesAt(l)])).toEqual([[0, 1], [1, 2], [2, 3]]);
  });
  it('the texts say the real numbers', () => {
    for (const [k, n] of [['bruiser.1', CN.heavy], ['bruiser.2', CN.cornered], ['bruiser.2', CN.corneredAt], ['wall.3', CN.digInAt], ['wrangler.2', CN.slow], ['mender.2', CN.healing], ['mender.3', CN.notYetAt]] as const) expect(t(`arcade.ab.${k}.text`)).toContain(`${n}%`);
    expect(t('arcade.rankNote')).toContain(`${LIMITS.damage}% damage`);
    expect(t('arcade.rankNote')).toContain(`${LIMITS.health}% health`);
  });
  const blow = (k: unknown, button: number, health = 1000) => {
    const s = ready(700, { kits: [k, null] });
    s.fighters[0].health = health;
    const was = s.fighters[1].health;
    run(s, 40, (i) => (i < 3 ? button : 0));
    return was - s.fighters[1].health;
  };
  it('Bruiser: heavy blows, then harder when cornered, then fury from the special; each only once open', () => {
    expect(blow(kit('bruiser', 1), BTN.heavy)).toBe(Math.trunc((MOVES.heavy.damage * (100 + CN.heavy)) / 100));
    expect(blow(kit('bruiser', 1), BTN.punch)).toBe(blow(null, BTN.punch));
    expect(blow(kit('bruiser', 1), BTN.kick, 200)).toBe(blow(null, BTN.kick));
    expect(blow(kit('bruiser', 2), BTN.kick, 200)).toBeGreaterThan(blow(null, BTN.kick));
    expect(blow(kit('bruiser', 2), BTN.kick, 900)).toBe(blow(null, BTN.kick));
    const angry = (open: number) => {
      const s = ready(850, { kits: [kit('bruiser', open, 'grasp-plain-even'), null] });
      s.fighters[0].meter = 400;
      run(s, 40, (i) => (i < 3 ? SPECIAL : 0));
      return s.fighters[0].fury > 0;
    };
    expect([angry(2), angry(3)]).toEqual([false, true]);
  });
  it('Wall: a shield at every bell, no loss from a blocked super, and digging in once a round', () => {
    expect(createFight({ kits: [kit('wall', 1), kit('wall', 0)] }).fighters.map((f) => f.shield)).toEqual([CN.bellShield, 0]);
    const chip = (open: number) => {
      const s = ready(1400, { powers: ['voltage', 'bone'], kits: [null, kit('wall', open)] });
      s.fighters[0].meter = 1000;
      s.fighters[1].shield = 0;
      const was = s.fighters[1].health;
      const e = run(s, 140, (i) => (i < 3 ? BTN.power : 0), () => BTN.block);
      expect(e.some((x) => x.type === 'block')).toBe(true);
      return was - s.fighters[1].health;
    };
    expect(chip(1)).toBeGreaterThan(0);
    expect(chip(2)).toBe(0);
    const s = ready(3000, { kits: [kit('wall', 3), null] });
    s.fighters[0].shield = 0;
    s.fighters[0].health = 200;
    expect(run(s, 3, () => 0).filter((e) => e.type === 'rally')).toHaveLength(1);
    expect(s.fighters[0].shield).toBe(CN.digIn);
    s.fighters[0].shield = 0;
    expect(run(s, 60, () => 0).filter((e) => e.type === 'rally')).toHaveLength(0);
    expect(s.fighters[0].shield).toBe(0);
  });
  it('Wrangler: throws slow, slowness lasts longer, the special is cheaper', () => {
    const thrown = (open: number) => {
      const s = ready(700, { kits: [kit('wrangler', open), null] });
      let slow = 0;
      for (let i = 0; i < 40; i++) {
        step(s, i < 3 ? BTN.grab : 0, 0);
        slow = Math.max(slow, s.fighters[1].slow);
      }
      return slow;
    };
    expect(thrown(0)).toBe(0);
    expect(thrown(1)).toBeGreaterThan(CN.throwSlow - 3);
    expect(thrown(2)).toBeGreaterThan(CN.throwSlow * 1.35);
  });
  it('Mender: poison is halved, healing gives more, and "not yet" works once and never on a fighter who is down', () => {
    const sick = (open: number) => {
      const s = ready(850, { kits: [{ signature: 'grasp-poison-even' }, kit('mender', open)] });
      s.fighters[0].meter = 400;
      let p = 0;
      for (let i = 0; i < 40; i++) {
        step(s, i < 3 ? SPECIAL : 0, 0);
        p = Math.max(p, s.fighters[1].poison);
      }
      return p;
    };
    expect(sick(1) / sick(0)).toBeCloseTo(0.5, 1);
    const healed = (open: number) => {
      const s = ready(3500, { powers: ['fungal', 'bone'], kits: [kit('mender', open), null] });
      s.fighters[0].meter = POWERS.fungal.second.cost;
      s.fighters[0].health = 600;
      run(s, 80, (i) => (i < 3 ? BTN.power | BTN.down : 0));
      return s.fighters[0].health - 600;
    };
    expect(healed(2)).toBe(Math.trunc(healed(1) * 1.2));
    const s = ready(3000, { kits: [kit('mender', 3), null] });
    s.fighters[0].health = 100;
    run(s, 60, () => 0);
    expect(s.fighters[0].health).toBe(100 + CN.notYet);
    // the frame the blow lands, then the same fight again with one point of health left on exactly that frame
    const press = (i: number) => (i < 3 ? BTN.heavy : 0);
    const dry = ready(700, { kits: [null, kit('mender', 3)] });
    let hit = 0;
    while (hit < 60 && !step(dry, press(hit), 0).some((x) => x.type === 'hit')) hit++;
    const down = ready(700, { kits: [null, kit('mender', 3)] });
    const e: FightEvent[] = [];
    for (let i = 0; i < 60; i++) {
      if (i === hit) down.fighters[1].health = 1;
      e.push(...step(down, press(i), 0));
    }
    expect(e.some((x) => x.type === 'roundEnd')).toBe(true);
    expect(e.some((x) => x.type === 'rally')).toBe(false);
  });
  it('no class is a sure winner over another, and full abilities do not decide a fight alone', () => {
    const rate = (a: unknown, b: unknown) => {
      let w = 0;
      for (let i = 0; i < 40; i++) w += share(a, b, i);
      return w / 40;
    };
    CLASSES.forEach((c, i) => {
      const against = CLASSES[(i + 1) % 4];
      for (const r of [rate(kit(c, 3), kit(against, 3)), rate(kit(c, 3), kit(c, 0))]) {
        expect(r, c).toBeGreaterThan(0.3);
        expect(r, c).toBeLessThan(0.75);
      }
    });
  }, 120_000);
  it('the computer has none on Easy, half on Normal and as many as the player on Hard', () => {
    const p = cleanProgress({ xp: MAX_XP });
    expect(LEVELS.map((l) => rivalAbilities(p, l))).toEqual([0, 1, 3]);
    expect(LEVELS.map((l) => rivalAbilities(cleanProgress(null), l))).toEqual([0, 0, 0]);
  });
});

describe('bosses', () => {
  it('only the second fighter can be one, and its numbers ignore whatever else is asked for', () => {
    for (const id of BOSS_IDS) {
      const s = createFight({ boss: id, powers: ['voltage', 'voltage'], stats: [null, { might: 10, grit: 9, spirit: 0 }], kits: [{ boss: id }, { cls: 'mender', open: 3, signature: 'bolt-plain-quick' }] });
      const [me, b] = s.fighters;
      expect([me.boss, me.maxHealth]).toEqual([null, RULES.health]);
      expect([b.boss, b.maxHealth, b.power, b.cls, b.open, b.signature]).toEqual([id, Math.trunc((RULES.health * BOSSES[id].health) / 100), BOSSES[id].power, BOSSES[id].cls, BOSSES[id].open, BODY_SIGNATURES[id]]);
      expect(b.stats).toEqual({ might: 0, grit: 0, spirit: 0 });
    }
    for (const bad of ['classic', 'Crimson', '', 7, null, {}, ['crimson'], '__proto__']) expect(createFight({ boss: bad }).fighters[1].maxHealth).toBe(RULES.health);
  });
  it('playing with a boss’s body gives no boss strength', () => {
    for (const id of BOSS_IDS) {
      const f = bodyFighter(id);
      expect(f.boss).toBeUndefined();
      expect(createFight({ kits: [f, f], powers: [f.power, f.power] }).fighters.map((x) => [x.boss, x.maxHealth])).toEqual([[null, RULES.health], [null, RULES.health]]);
      expect(bossFighter(id).boss).toBe(id);
    }
  });
  it('gets angry once a round, under half its health, and keeps its strength in the next round', () => {
    const s = ready(3000, { boss: 'crimson' });
    const b = () => s.fighters[1];
    b().shield = 0;
    b().health = Math.ceil(b().maxHealth / 2);
    expect(run(s, 5, () => 0).some((e) => e.type === 'rally')).toBe(false);
    b().health--;
    expect(run(s, 5, () => 0).filter((e) => e.type === 'rally')).toHaveLength(1);
    expect([b().shield, b().fury > 0]).toEqual([BOSSES.crimson.shield, true]);
    b().health = 50;
    expect(run(s, 30, () => 0).some((e) => e.type === 'rally')).toBe(false);
    s.fighters[0].health = 0;
    b().shield = 0;
    s.clock = 1;
    for (let i = 0; i < 900 && !(s.round === 2 && s.phase === 'fight'); i++) step(s, 0, 0);
    expect([s.round, b().boss, b().maxHealth, b().rallied]).toEqual([2, 'crimson', Math.trunc((RULES.health * BOSSES.crimson.health) / 100), false]);
  });
  it('open one after another; losing, repeats and jumping ahead open nothing', () => {
    let p = cleanProgress(null);
    expect(BOSS_IDS.map((b) => bossOpen(b, p.bosses))).toEqual([true, false, false, false, false, false]);
    expect(awardBoss(p, 'boss', 'lost').bosses).toEqual([]);
    expect(awardBoss(p, 'crimson', 'won').bosses).toEqual([]);
    p = awardBoss(p, 'boss', 'won');
    expect([p.bosses, p.xp]).toEqual([['boss'], BOSSES.boss.xp]);
    expect(bossXp(p, 'boss', 'won')).toBeLessThan(BOSSES.boss.xp);
    expect(awardBoss(p, 'boss', 'won').bosses).toEqual(['boss']);
    for (const b of BOSS_IDS.slice(1)) p = awardBoss(p, b, 'won');
    expect(p.bosses).toEqual([...BOSS_IDS]);
    expect(p.xp).toBeLessThanOrEqual(MAX_XP);
  });
});

describe('what is kept on the device', () => {
  it('survives a round trip and an old version without the new fields', () => {
    let p: ArcadeProgress = { ...cleanProgress({ xp: 460, power: 'bog', blood: false }), cls: 'wall' };
    expect([p.cls, p.signatures, p.bosses, p.power, p.blood]).toEqual(['wall', {}, [], 'bog', false]);
    p = awardBoss(chooseSignature(p, 'own-0a1b2c', 'wave-slow-quick'), 'boss', 'won');
    expect(cleanProgress(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(award(p, 'easy', 'won').signatures).toEqual(p.signatures);
  });
  it('broken or made-up data gives no boss, class or power that does not exist', () => {
    for (const v of [{ cls: 'god' }, { cls: ['wall'] }, { signatures: [] }, { signatures: 'x' }, { signatures: { classic: 'nuke', 'own-1': 5, crimson: 'bolt-plain-quick', '../x': 'bolt-plain-quick' } }, { bosses: ['crimson'] }, { bosses: { 0: 'boss' } }, { bosses: 'boss' }, { bosses: [null, 'x'] }]) {
      const p = cleanProgress(v);
      expect([p.cls, p.signatures, p.bosses]).toEqual([null, {}, []]);
    }
    expect(cleanProgress({ bosses: ['mascot', 'boss', 'boss', 'crimson'] }).bosses).toEqual(['boss']);
    const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`own-${i}`, 'bolt-plain-quick']));
    expect(Object.keys(cleanProgress({ signatures: many }).signatures)).toHaveLength(64);
  });
  it('only the plain body and own characters choose their special power, the newest choice always counts', () => {
    const p = cleanProgress(null);
    for (const b of ['crimson', 'walker', 'sexton', '__proto__', 'own-', 'own-../x']) {
      expect(canChooseSignature(b)).toBe(false);
      expect(chooseSignature(p, b, 'bolt-plain-quick')).toBe(p);
    }
    expect(chooseSignature(p, 'classic', 'nuke' as Signature)).toBe(p);
    let q = p;
    for (let i = 0; i < 100; i++) q = chooseSignature(q, `own-${i}`, 'trap-slow-heavy');
    expect(Object.keys(q.signatures)).toHaveLength(64);
    expect(q.signatures['own-99']).toBe('trap-slow-heavy');
    expect(q.signatures['own-0']).toBeUndefined();
  });
});
