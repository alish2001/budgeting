/**
 * A scenario's colour is a tint: a place from 0 to 1 along a ramp through the
 * app's own palette. Describing a scenario moves it, a little less each time,
 * so the colour closes in on one as the picture gets clearer.
 */

/** Where Lab's ideas start, in order. Far apart, so each looks like its own. */
const STARTS = [0.4, 0.2, 0.6, 0, 1, 0.8];

export function getStartTint(index: number): number {
  return STARTS[index % STARTS.length];
}

/** Ones made before colours were kept go by their place in the list. */
export function tintOf(scenario: { tint?: number }, index: number): number {
  return scenario.tint ?? getStartTint(index);
}

/** From -1 to 1, never too close to 0 to notice, and the same for the same text. */
function sway(text: string): number {
  let hash = 0x811c9dc5;
  for (const character of text) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 0x01000193) >>> 0;
  }
  hash = (hash ^ (hash >>> 15)) >>> 0;
  const size = 0.5 + ((hash >>> 1) % 1000) / 2000;
  return hash % 2 === 0 ? size : -size;
}

/** Each character moves it by less than the one before. */
function follow(text: string, first: number, fade: number): number {
  let moved = 0;
  for (let end = 1; end <= text.length; end += 1) {
    moved += sway(text.slice(0, end)) * first * fade ** (end - 1);
  }
  return moved;
}

/** Keeps clear of tints in use, by closing up the gaps around them. */
export function avoidTints(tint: number, taken: number[]): number {
  if (taken.length === 0) return tint;
  const radius = Math.min(0.07, 0.35 / taken.length);
  const free: [number, number][] = [];
  let from = 0;
  for (const used of [...taken].sort((a, b) => a - b)) {
    if (used - radius > from) free.push([from, used - radius]);
    from = Math.max(from, used + radius);
  }
  if (from < 1) free.push([from, 1]);
  let left = tint * free.reduce((sum, [start, end]) => sum + end - start, 0);
  for (const [start, end] of free) {
    if (left <= end - start) return start + left;
    left -= end - start;
  }
  return free.at(-1)?.[1] ?? tint;
}

export interface Description {
  name?: string;
  amount?: number;
  /** Everything after that: how it's paid, the rate, when… */
  details?: string[];
}

export function getTint(
  start: number,
  { name = "", amount = 0, details = [] }: Description,
  taken: number[] = [],
): number {
  const said = name.trimStart().toLowerCase();
  const moved =
    start +
    follow(said, 0.42, 0.74) +
    (amount > 0 ? follow(String(amount), said ? 0.1 : 0.42, 0.66) : 0) +
    details.reduce((sum, detail, index) => sum + sway(detail) * 0.03 * 0.7 ** index, 0);
  // Turns back at either end of the ramp, so it never jumps across it
  const lap = ((moved % 2) + 2) % 2;
  return avoidTints(lap > 1 ? 2 - lap : lap, taken);
}
