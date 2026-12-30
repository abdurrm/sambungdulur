import type { TreeDoc } from './types';
import { selectVisible } from '../layout/visible';

/** The highest number offered; a deeper tree goes from there to "All". */
const MOST = 10;

/** How many generations there are above and below the focus person. */
export interface Reach {
  up: number;
  down: number;
}
export function reachOf(doc: TreeDoc, focusId: string): Reach {
  const gens = [...selectVisible(doc, focusId, doc.order.length, doc.order.length).gen.values()];
  return { up: gens.reduce((a, g) => Math.max(a, -g), 0), down: gens.reduce((a, g) => Math.max(a, g), 0) };
}

/**
 * Generations shown above/below the focus person step through 0, 1, …, then "All" (-1), and back.
 * The number that already shows the whole tree is "All", so that every step changes what is on screen.
 */
export function stepGeneration(cur: number, delta: 1 | -1, reach = Infinity): number {
  const all = Math.min(reach, MOST + 1);
  if (delta > 0) return cur < 0 || cur + 1 >= all ? -1 : cur + 1;
  return Math.max(0, (cur < 0 ? all : Math.min(cur, all)) - 1);
}
