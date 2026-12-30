/**
 * Looking after the database from a terminal: `bun run db <command>`.
 * It uses DATABASE_URL, so the same commands work on this computer or on any host.
 */
import { Pool } from "pg";
import { setAccess } from "@/backend/assistant/access";
import type { Database } from "@/backend/db";
import { fetchLunchMoney } from "@/backend/imports/lunch-money";
import { syncLunchMoney } from "@/backend/imports/sync";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { createPostgres } from "@/backend/postgres";
import { refreshEstimates } from "@/backend/prices/estimates";
import { refreshMarketPrices } from "@/backend/prices/market";
import { marketSources } from "@/backend/prices/sources";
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
    const market = await refreshMarketPrices(database, marketSources(), today);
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
    const data = await fetchLunchMoney({
      key, since: "2000-01-01", until: today, signal: AbortSignal.timeout(10 * 60_000),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    return syncLunchMoney(database, person, data, today);
  },

  /** `bun run db assistant you@example.com`: gives them the assistant, and the say over who else has it, in Settings. */
  async assistant() {
    await setAccess(database, await findPerson(database), { isOn: true, canManage: true });
    return "on, and they can switch it on for others in Settings";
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
