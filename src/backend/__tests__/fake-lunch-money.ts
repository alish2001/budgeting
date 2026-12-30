/**
 * A made-up Lunch Money, for tests and for trying a sync by hand:
 * `bun src/backend/__tests__/fake-lunch-money.ts`, then start the app with
 * LUNCH_MONEY_API=http://localhost:4010 and connect with the key "made-up-key".
 */
type Json = Record<string, unknown>;

export const FAKE_KEY = "made-up-key";
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const account = (id: number, type: string, name: string, balance: number, rest: Json = {}): Json => ({
  id, type, name, display_name: name, balance: String(balance), to_base: balance, currency: "cad", status: "active", ...rest,
});
export const purchase = (id: number, ago: number, payee: string, amount: number, category_id: number | null, rest: Json = {}): Json => ({
  id, date: day(ago), payee, amount: amount.toFixed(4), to_base: amount, currency: "cad", category_id, plaid_account_id: 2,
  manual_account_id: null, is_pending: false, status: "reviewed", notes: null, ...rest,
});

export function madeUpMoney() {
  return {
    key: FAKE_KEY,
    me: { id: 1, name: "Demo", primary_currency: "cad" } as Json,
    manual: [account(1, "vehicle", "Civic", 21500)],
    plaid: [
      account(1, "depository", "Chequing", 4210.55),
      account(2, "credit", "Visa", 1312.4),
      account(3, "depository", "US savings", 1000, { currency: "usd", to_base: 1380 }),
    ],
    crypto: [{ id: 1, name: "Bitcoin", symbol: "btc", balance: "0.05", to_base: 6000, currency: "btc" }] as Json[],
    categories: [
      { id: 10, name: "Food", is_group: true, children: [{ id: 11, name: "Groceries" }, { id: 12, name: "Restaurants" }] },
      { id: 13, name: "Pets" },
      { id: 14, name: "Paycheque", is_income: true },
      { id: 15, name: "Card payments", exclude_from_totals: true },
    ] as Json[],
    transactions: Array.from({ length: 90 }, (_, index) => [
      purchase(index * 4 + 1, index + 1, "Loblaws", 62.4, 11),
      purchase(index * 4 + 2, index + 1, "Noodle House", 27.1, 12),
      purchase(index * 4 + 3, index + 1, "Pet Valu", 18.25, 13),
      purchase(index * 4 + 4, index + 1, "Acme Payroll", -210, 14, { plaid_account_id: 1 }),
    ]).flat(),
    history: [{
      source: { type: "plaid", plaid_account_id: 1 },
      balances: [{ type: "historical", month: "2026-01", balance: "3000.0000", currency: "cad" }],
    }] as Json[],
    /** Every request answers with this instead, when set. */
    failWith: null as number | null,
  };
}

export function answer(money: ReturnType<typeof madeUpMoney>, request: Request): Response {
  if (request.method !== "GET") return Response.json({ message: "This only gets read" }, { status: 405 });
  if (money.failWith) return Response.json({ message: "Down" }, { status: money.failWith });
  if (request.headers.get("authorization") !== `Bearer ${money.key}`) return Response.json({ message: "Unauthorized" }, { status: 401 });
  const { pathname, searchParams: query } = new URL(request.url);
  const lists: Record<string, Json> = {
    "/me": money.me, "/manual_accounts": { manual_accounts: money.manual }, "/plaid_accounts": { plaid_accounts: money.plaid },
    "/crypto/manual": { crypto_manual: money.crypto }, "/crypto/synced": { crypto_synced: [] },
    "/categories": { categories: money.categories }, "/balance_history": { balance_history: money.history },
  };
  if (pathname !== "/transactions") {
    return lists[pathname] ? Response.json(lists[pathname]) : Response.json({ message: "Nothing here" }, { status: 404 });
  }
  const [since, until] = [query.get("start_date") ?? "", query.get("end_date") ?? "9999"];
  const [offset, limit] = [Number(query.get("offset")), Number(query.get("limit"))];
  const found = money.transactions.filter(({ date }) => (date as string) >= since && (date as string) <= until)
    .filter(({ updated_at }) => !query.has("updated_since") || String(updated_at ?? "") > query.get("updated_since")!)
    .filter(({ group_parent_id }) => !group_parent_id || query.get("include_group_children") === "true");
  return Response.json({ transactions: found.slice(offset, offset + limit), has_more: offset + limit < found.length });
}

if (import.meta.main) {
  let money = madeUpMoney();
  Bun.serve({
    port: 4010,
    async fetch(request) {
      // The app's own importer asks from the browser.
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization" };
      if (request.method === "OPTIONS") return new Response(null, { headers });
      // Change anything while it runs: POST { "plaid": [...] } to /change.
      if (request.method === "POST" && new URL(request.url).pathname === "/change") {
        money = { ...money, ...((await request.json()) as Partial<typeof money>) };
        return Response.json(money, { headers });
      }
      const response = answer(money, request);
      Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
      return response;
    },
  });
  console.log("Made-up Lunch Money on http://localhost:4010");
}
