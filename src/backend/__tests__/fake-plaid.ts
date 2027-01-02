/**
 * A made-up Plaid with one made-up bank, for tests and for trying things by hand:
 * `bun src/backend/__tests__/fake-plaid.ts`, then start the app with PLAID_API=http://localhost:4011,
 * PLAID_CLIENT_ID=made-up and PLAID_SECRET=made-up. Plaid's window itself isn't here; the
 * browser tests stand in for it.
 */
type Json = Record<string, unknown>;

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
export const account = (id: string, type: string, subtype: string, name: string, mask: string, current: number, currency = "CAD") => ({
  account_id: id, type, subtype, name, official_name: null, mask, balances: { current, available: null, iso_currency_code: currency, unofficial_currency_code: null },
});
/** Out of the account is positive. */
export const line = (id: string, accountId: string, ago: number, name: string, amount: number, detailed: string | null, rest: Json = {}) => ({
  transaction_id: id, account_id: accountId, amount, date: day(ago), authorized_date: null, name, merchant_name: null, pending: false,
  iso_currency_code: "CAD", unofficial_currency_code: null,
  personal_finance_category: detailed && { primary: PRIMARIES.find((primary) => detailed.startsWith(`${primary}_`)) ?? "", detailed }, ...rest,
});
const PRIMARIES = ["INCOME", "TRANSFER_IN", "TRANSFER_OUT", "LOAN_PAYMENTS", "FOOD_AND_DRINK", "RENT_AND_UTILITIES", "TRANSPORTATION", "GENERAL_MERCHANDISE"];

export function madeUpBank() {
  return {
    accounts: [
      account("chq", "depository", "checking", "Everyday Chequing", "1234", 4210.55),
      account("visa", "credit", "credit card", "Cash Back Visa", "9876", 1312.4),
    ],
    /** What each read since the one before brings. The cursor is how many were read. */
    news: [{
      added: [
        ...Array.from({ length: 60 }, (_, index) => line(`g${index}`, "visa", index + 1, "LOBLAWS 1029", 62.4 + index, "FOOD_AND_DRINK_GROCERIES", { merchant_name: "Loblaws" })),
        line("pay", "chq", 3, "ACME PAYROLL", -2100, "INCOME_WAGES"),
        line("card-out", "chq", 5, "ONLINE BANKING PAYMENT", 500, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
        line("card-in", "visa", 4, "PAYMENT RECEIVED - THANK YOU", -500, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
        line("rent", "chq", 6, "INTERAC E-TRANSFER SENT JO", 1800, "TRANSFER_OUT_ACCOUNT_TRANSFER"),
        line("waiting", "visa", 0, "NOODLE HOUSE", 30, "FOOD_AND_DRINK_RESTAURANT", { pending: true }),
      ], modified: [], removed: [],
    }] as { added: Json[]; modified: Json[]; removed: { transaction_id: string }[] }[],
    status: "HISTORICAL_UPDATE_COMPLETE",
    /** Tokens that work. */
    tokens: new Set<string>(),
    /** Every request but ending a connection answers with this, when set. */
    failWith: null as { error_type: string; error_code: string } | null,
    asked: [] as string[],
  };
}
export type MadeUpBank = ReturnType<typeof madeUpBank>;

/** Small, so that reading in pages gets tried too. */
const PAGE = 25;

export async function answerPlaid(bank: MadeUpBank, request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  const body = (await request.json()) as Record<string, string>;
  bank.asked.push(pathname);
  const fail = (error_type: string, error_code: string) => Response.json({ error_type, error_code, request_id: "made-up" }, { status: 400 });
  if (!request.headers.get("plaid-client-id") || !request.headers.get("plaid-secret")) return fail("INVALID_INPUT", "INVALID_API_KEYS");
  if (pathname === "/link/token/create") return Response.json({ link_token: body.access_token ? "link-again" : "link-new" });
  if (pathname === "/item/public_token/exchange") {
    const token = `access-${crypto.randomUUID()}`;
    bank.tokens.add(token);
    return Response.json({ access_token: token, item_id: `item-${crypto.randomUUID()}` });
  }
  if (!bank.tokens.has(body.access_token)) return fail("INVALID_INPUT", "INVALID_ACCESS_TOKEN");
  if (pathname === "/item/remove") {
    bank.tokens.delete(body.access_token);
    return Response.json({ request_id: "made-up" });
  }
  if (bank.failWith) return fail(bank.failWith.error_type, bank.failWith.error_code);
  if (pathname === "/accounts/get") return Response.json({ accounts: bank.accounts });
  if (pathname === "/transactions/sync") {
    const all = bank.news.flatMap(({ added, modified, removed }) => [
      ...added.map((row) => ({ added: row })), ...modified.map((row) => ({ modified: row })), ...removed.map((row) => ({ removed: row })),
    ]) as { added?: Json; modified?: Json; removed?: Json }[];
    const from = Number(body.cursor ?? 0);
    const page = bank.status === "NOT_READY" ? [] : all.slice(from, from + PAGE);
    return Response.json({
      added: page.flatMap((row) => row.added ?? []), modified: page.flatMap((row) => row.modified ?? []), removed: page.flatMap((row) => row.removed ?? []),
      next_cursor: bank.status === "NOT_READY" ? "" : String(from + page.length), has_more: bank.status !== "NOT_READY" && from + page.length < all.length, transactions_update_status: bank.status,
    });
  }
  return fail("INVALID_REQUEST", "NOT_FOUND");
}

if (import.meta.main) {
  const bank = madeUpBank();
  Bun.serve({ port: 4011, fetch: (request) => answerPlaid(bank, request) });
  console.log("Made-up Plaid on http://localhost:4011");
}
