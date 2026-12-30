/**
 * Looking after the database from a terminal: `bun run db <command>`.
 * It uses DATABASE_URL, so the same commands work on this computer or on any host.
 */
import { Pool } from "pg";
import type { Database } from "@/backend/db";
import { readLunchMoneyData, type LunchMoneyData } from "@/backend/imports/lunch-money";
import { writeBatch } from "@/backend/imports/write";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { createPostgres } from "@/backend/postgres";
import { refreshEstimates } from "@/backend/prices/estimates";
import { bankOfCanada, refreshMarketPrices } from "@/backend/prices/market";
import { addSample } from "@/backend/sample";
import { createLogin } from "@/backend/server";

const { DATABASE_URL_UNPOOLED, DATABASE_URL = "postgres://postgres:oversight@localhost:5432/oversight" } = process.env;
const [command, email] = process.argv.slice(2);
const pool = new Pool({ connectionString: DATABASE_URL_UNPOOLED ?? DATABASE_URL });
const database = createPostgres(pool);
const today = new Date().toISOString().slice(0, 10);

async function findPerson(db: Database): Promise<string> {
  const [row] = await db.asSystem((tx) => tx.query<{ id: string }>(`select id from ${createLogin(pool, DATABASE_URL).usersTable} where email = $1`, [email ?? ""]));
  if (!row) throw new Error("Give the email of someone who has signed up");
  await addPerson(db, row.id);
  return row.id;
}

const COMMANDS: Record<string, () => Promise<unknown>> = {
  migrate: () => migrate(database),

  /** A login you can use straight away: demo@example.com / oversight-demo. Never next to anyone's real money. */
  async sample() {
    await migrate(database);
    const login = createLogin(pool, DATABASE_URL);
    // Its made-up market prices are shared, so they would change what other people's holdings are worth
    const others = await pool.query(
      `select 1 from accounts join members using (space_id)
        where user_id::text not in (select id::text from ${login.usersTable} where email = 'demo@example.com') limit 1`,
    );
    if (others.rows.length > 0) return "left out: someone else has accounts here";
    const origin = process.env.NEON_AUTH_BASE_URL ? "http://localhost:3000" : (process.env.BETTER_AUTH_URL ?? "http://localhost:3000");
    const ask = async (what: string) => {
      const response = await login.handle(new Request(`${origin}/api/auth/${what}/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ name: "Demo", email: "demo@example.com", password: "oversight-demo" }),
      }));
      return response.ok ? ((await response.json()) as { user: { id: string } }).user.id : null;
    };
    const id = (await ask("sign-in")) ?? (await ask("sign-up"));
    if (!id) throw new Error("Couldn’t sign the demo person in or up");
    const known = await pool.query("select 1 from accounts join members using (space_id) where user_id = $1 limit 1", [id]);
    if (known.rows.length === 0) await addSample(database, today, id);
    return "demo@example.com / oversight-demo";
  },

  /** Every day: new market prices for everyone, then each space's estimates. */
  async prices() {
    await database.asSystem((db) =>
      db.query(`insert into price_rules (asset_id, method, provider, provider_symbol)
                select id, 'market', 'bank-of-canada', 'FXUSDCAD' from assets where kind = 'currency' and symbol = 'CAD'
                on conflict do nothing`));
    const market = await refreshMarketPrices(database, [bankOfCanada()], today);
    const spaces = await database.asSystem((db) =>
      db.query<{ space_id: string; user_id: string }>("select distinct on (space_id) space_id, user_id from members"));
    for (const { space_id, user_id } of spaces) await database.asUser(user_id, (db) => refreshEstimates(db, today), space_id);
    return { ...market, spaces: spaces.length };
  },

  /** `LUNCH_MONEY_KEY=... bun run db lunch-money you@example.com`. The key isn't kept. */
  async "lunch-money"() {
    const key = process.env.LUNCH_MONEY_KEY;
    if (!key) throw new Error("Set LUNCH_MONEY_KEY for this one command");
    const person = await findPerson(database);
    const get = async (path: string) => {
      const response = await fetch(`https://api.lunchmoney.dev/v2${path}`, { headers: { Authorization: `Bearer ${key}` } });
      if (!response.ok) throw new Error(`Lunch Money ${path.split("?")[0]}: ${response.status}`);
      return response.json();
    };
    const [me, manual, plaid, cryptoManual, cryptoSynced, categories, history] = await Promise.all([
      get("/me"), get("/manual_accounts"), get("/plaid_accounts"), get("/crypto/manual"), get("/crypto/synced"),
      get("/categories?format=nested"), get("/balance_history"),
    ]);
    const transactions: LunchMoneyData["transactions"] = [];
    for (let isMore = true; isMore;) {
      const page = await get(`/transactions?start_date=2000-01-01&end_date=${today}&limit=1000&offset=${transactions.length}`);
      transactions.push(...page.transactions);
      isMore = page.has_more === true && page.transactions.length > 0;
    }
    const counts = await writeBatch(database, person, readLunchMoneyData({
      me, manualAccounts: manual.manual_accounts, plaidAccounts: plaid.plaid_accounts,
      cryptoManual: cryptoManual.crypto_manual, cryptoSynced: cryptoSynced.crypto_synced,
      categories: categories.categories, transactions, balanceHistory: history.balance_history,
    }, today));
    await database.asUser(person, (db) => refreshEstimates(db, today));
    return counts;
  },
};

const run = COMMANDS[command];
if (!run) {
  console.error(`Use one of: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(1);
}
try {
  console.log(command, await run());
} finally {
  await database.close();
}
