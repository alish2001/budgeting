/** How many colours a scenario can have. */
export const COLOR_SLOTS = 6;

/** The first free colour from a preferred one on. Any, once all are in use. */
export function nextColorSlot(preferred: number, taken: number[]): number {
  for (let step = 0; step < COLOR_SLOTS; step += 1) {
    const slot = (preferred + step) % COLOR_SLOTS;
    if (!taken.includes(slot)) return slot;
  }
  return preferred % COLOR_SLOTS;
}

/** The colour a name and amount come out as: always the same one for the same pair. */
export function pickColorSlot(name: string, amount: number, taken: number[] = []): number {
  let hash = 0x811c9dc5;
  for (const character of `${name.trim().toLowerCase()}|${amount}`) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return nextColorSlot(((hash ^ (hash >>> 15)) >>> 0) % COLOR_SLOTS, taken);
}
