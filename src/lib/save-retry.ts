/** Null means wait for explicit user action. Never shorten a server cooldown. */
export function retryDelay(attempt: number, response?: Response, now = Date.now()): number | null {
  if (attempt >= 4) return null;
  if (response && response.status < 500 && ![408, 429].includes(response.status)) return null;
  const header = response?.headers.get("retry-after");
  const delay = !header ? 0 : /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  if (delay > 2_147_483_647) return null;
  return Math.max(2000 * 2 ** attempt, delay || 0);
}
