/**
 * What the hands do while a zombie does something (W-192): flat on the floor when it crawls, fists when it is angry, round
 * a fork when it eats. As the clips were made: the right hand works; a mirrored clip swaps the two. What is not listed
 * hangs relaxed.
 */
import type { AnyAnimState, CarryItem } from '../../shared/appearance';
import type { HandPoseName, HandSide } from './fingers';

/** A pose of the fingers, or a hand closed round a bar (handlebars, a rope, a broom). */
export type HandWork = HandPoseName | 'bar';

const both = (p: HandWork): readonly [HandWork, HandWork] => [p, p];
/** [left, right] */
const DURING: Readonly<Partial<Record<AnyAnimState, readonly [HandWork, HandWork]>>> = {
  crawl: both('open'),
  sitEat: ['open', 'pinch'],
  standEat: ['open', 'pinch'],
  sitComputer: both('keys'),
  sitRead: both('cup'),
  read: both('cup'),
  sitChess: ['relaxed', 'pinch'],
  talk: both('gesture'),
  sitTalk: both('gesture'),
  cry: both('cup'),
  angry: both('fist'),
  flirt: both('gesture'),
  hug: both('open'),
  wave: ['relaxed', 'open'],
  cheer: both('fist'),
  dance: both('gesture'),
  cook: ['open', 'pinch'],
  clean: both('open'),
  washHands: both('cup'),
  shower: both('cup'),
  exercise: both('fist'),
  paint: ['relaxed', 'pinch'],
  embalm: ['open', 'pinch'],
  stitch: both('pinch'),
  phone: ['relaxed', 'hold'],
  admire: both('gesture'),
  pickup: ['relaxed', 'cup'],
  stretch: both('open'),
  feral: both('claw'),
  yawn: ['relaxed', 'open'],
  disgusted: both('open'),
  applyMakeup: ['relaxed', 'pinch'],
  adjustWig: both('cup'),
  spray: ['relaxed', 'hold'],
  selfie: ['relaxed', 'hold'],
  pose: both('gesture'),
  saw: ['open', 'bar'],
  solder: both('pinch'),
  rummage: both('cup'),
  fixVehicle: ['open', 'bar'],
  rideBike: both('bar'),
  rideMoped: both('bar'),
  drive: both('bar'),
  officiate: both('cup'),
  prank: both('gesture'),
  jump: both('gesture'),
  buildSnow: both('cup'),
  dig: both('bar'),
  fishCast: both('bar'),
  fishWait: both('bar'),
  crouchPet: ['relaxed', 'open'],
  swing: both('bar'),
  row: both('bar'),
  pray: both('open'),
  toast: ['relaxed', 'hold'],
  warmHands: both('open'),
  chase: both('claw'),
  playGuitar: ['cup', 'pinch'],
  playKeys: both('keys'),
  cue: ['cup', 'bar'],
  swingMallet: both('bar'),
  punch: both('fist'),
  djScratch: both('open'),
};

/** What the hand of this side does during a clip (`mirrored`: the clip is played with left and right exchanged). */
export function handWork(clip: AnyAnimState, side: HandSide, mirrored = false): HandWork {
  const row = Object.prototype.hasOwnProperty.call(DURING, clip) ? DURING[clip] : undefined;
  return row ? row[(side === 'R') === !mirrored ? 1 : 0] : 'relaxed';
}

/** The hand under or round something carried. */
const CARRYING: Readonly<Record<CarryItem, HandWork>> = {
  plate: 'open', dish: 'open', ingredients: 'open', pizza: 'open', book: 'open', limb: 'cup', phone: 'cup', brush: 'cup',
};
export const handCarrying = (item: CarryItem): HandWork => CARRYING[item];
