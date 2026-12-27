import type { Vec3 } from './types.js';

// Death by Chocolate has its own table, left of the path to the lake.
export const DESSERT: Vec3 = [-6, 0, -5.2];
// The bowl empties after this many shared spoonfuls, then it can be refilled.
export const SPOONFULS = 8;
// Where the pair stands to share: side by side with the table, on the garden side.
export const DESSERT_STAND: Vec3 = [DESSERT[0], 0, DESSERT[2] + 1.08];
export const DESSERT_REACH = 3;
