/**
 * Looking after the database from a terminal: `bun run db <command>`.
 * It uses DATABASE_URL, so the same commands work on this computer or on any host.
 */
import { Pool } from "pg";
import type { Database } from "@/backend/db";
import { readLunchMoneyData, type LunchMoneyData } from "@/backend/imports/lunch-money";
import { currency } from "@/backend/imports/batch";
import { findAssets, writeBatch } from "@/backend/imports/write";
import { migrate } from "@/backend/migrations";
import { createPostgres } from "@/backend/postgres";
import { refreshEstimates } from "@/backend/prices/estimates";
import { bankOfCanada, refreshMarketPrices } from "@/backend/prices/market";
import { createAuth } from "@/backend/auth";
import { addSample } from "@/backend/sample";

const { DATABASE_URL = "postgres://postgres:oversight@localhost:5432/oversight" } = process.env;
const [command, email] = process.argv.slice(2);
const pool = new Pool({ connectionString: DATABASE_URL });
const database = createPostgres(pool);
const today = new Date().toISOString().slice(0, 10);

async function findPerson(db: Database): Promise<string> {
  const [row] = await db.asSystem((tx) => tx.query<{ id: string }>("select id from auth_users where email = $1", [email ?? ""]));
  if (!row) throw new Error("Give the email of someone who has signed up");
  await db.asSystem((tx) => tx.query("insert into profiles (id) values ($1) on conflict do nothing", [row.id]));
  await findAssets(db, [currency("CAD"), currency("USD")]);
  return row.id;
}

const COMMANDS: Record<string, () => Promise<unknown>> = {
  migrate: () => migrate(database),

  /** A login you can use straight away: demo@example.com / oversight-demo. */
  async sample() {
    await migrate(database);
    const auth = createAuth(pool, { url: "http://localhost:3000", secret: process.env.BETTER_AUTH_SECRET ?? crypto.randomUUID() + crypto.randomUUID() });
    const known = await pool.query("select 1 from auth_users where email = 'demo@example.com'");
    if (known.rows.length > 0) return "already there";
    const { user } = await auth.api.signUpEmail({ body: { name: "Demo", email: "demo@example.com", password: "oversight-demo" } });
    await addSample(database, today, user.id);
    return "demo@example.com / oversight-demo";
  },

  /** Every day: new market prices for everyone, then each person's estimates. */
  async prices() {
    await database.asSystem((db) =>
      db.query(`insert into price_rules (asset_id, method, provider, provider_symbol)
                select id, 'market', 'bank-of-canada', 'FXUSDCAD' from assets where kind = 'currency' and symbol = 'CAD'
                on conflict do nothing`));
    const market = await refreshMarketPrices(database, [bankOfCanada()], today);
    const people = await database.asSystem((db) => db.query<{ id: string }>("select id from profiles"));
    for (const { id } of people) await database.asUser(id, (db) => refreshEstimates(db, today));
    return { ...market, people: people.length };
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
