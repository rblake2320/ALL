/**
 * Game minutes a purchase or a wall has to stand before a quest counts it. The clock stands still while the player buys
 * and builds, so one minute is enough to catch something that is undone again; at 15 the step ticked long after the
 * player had done it. A room's score is read over a few minutes, because its smell and its light change.
 */
export const SETTLED = 1;
export const ROOM_SETTLED = 5;
