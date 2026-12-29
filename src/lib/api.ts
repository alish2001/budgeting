/** Tokens last 15 minutes; asking again a little early avoids sending a stale one. */
const TOKEN_LASTS_MS = 10 * 60_000;

let current: { token: string; until: number } | null = null;

/** Null when nobody is signed in. Fails when the server can't be reached. */
export async function getToken(): Promise<string | null> {
  if (current && Date.now() < current.until) return current.token;
  const response = await fetch("/api/auth/token");
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`Sign-in: ${response.status}`);
  const { token } = (await response.json()) as { token: string };
  current = { token, until: Date.now() + TOKEN_LASTS_MS };
  return token;
}

/** Asks our backend something as whoever is signed in: 401 when nobody is. */
export async function callApi(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const token = await getToken();
  if (!token) return new Response(null, { status: 401 });
  const response = await fetch(path, {
    method: init.method,
    headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (response.status === 401) current = null;
  return response;
}
