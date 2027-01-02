/** Null means wait for explicit user action. Never shorten a server cooldown. */
export function retryDelay(attempt: number, response?: Response, now = Date.now()): number | null {
  if (attempt >= 4) return null;
  if (response && response.status < 500 && ![408, 429].includes(response.status)) return null;
  const header = response?.headers.get("retry-after");
  const delay = !header ? 0 : /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  if (delay > 2_147_483_647) return null;
  return Math.max(2000 * 2 ** attempt, delay || 0);
}

const SAVE_AFTER_MS = 900;
const WINDOW_MS = 30 * 60_000;
/** More than anyone edits by hand in that time. */
const USUAL_SAVES = 150;
const LONGEST_WAIT_MS = 60_000;

/**
 * How long to wait before saving by itself, given when the last saves started. If something ever
 * keeps asking for saves without anyone editing, it gets about 300 an hour instead of thousands.
 */
export function saveDelay(saves: number[], now = Date.now()): number {
  const extra = saves.filter((at) => now - at < WINDOW_MS).length - USUAL_SAVES;
  return extra < 0 ? SAVE_AFTER_MS : Math.min(LONGEST_WAIT_MS, SAVE_AFTER_MS * 2 ** (extra + 1));
}
