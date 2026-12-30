/**
 * Fills someone's account with 50,000 made-up purchases, to measure what a big one costs:
 * `bun scripts/measure/seed.ts <email> [count]`. Only for a database with nobody real in it.
 */
import { Pool } from "pg";
import { currency, type ImportBatch } from "@/backend/imports/batch";
import { LUNCH_MONEY } from "@/backend/imports/lunch-money";
import { writeBatch } from "@/backend/imports/write";
import { addPerson } from "@/backend/people";
import { loadState, saveState } from "@/backend/plan-store";
import { createPostgres } from "@/backend/postgres";
import { createLogin } from "@/backend/server";
import { createDefaultPlan } from "@/lib/budget-plan";

const { DATABASE_URL = "" } = process.env;
const [email, count = "50000"] = process.argv.slice(2);
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(DATABASE_URL)) throw new Error("Only for a database on this computer");
const COUNT = Number(count);
const pool = new Pool({ connectionString: DATABASE_URL });
const database = createPostgres(pool);

// The same every time
let state = 7;
const random = () => {
  state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
  return state / 0x7fffffff;
};
const pick = <Item>(list: Item[]) => list[Math.floor(random() * list.length)];
const letters = (seed: number) => {
  let word = "";
  for (let rest = seed + 26; rest > 0; rest = Math.floor(rest / 26)) word += String.fromCharCode(97 + (rest % 26));
  return word;
};
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const DAYS = 5 * 365;
const CAD = currency("CAD");

const KINDS = ["Groceries", "Restaurants", "Coffee", "Fuel", "Clothes", "Pharmacy", "Books", "Hardware", "Travel", "Streaming"];
const shops = Array.from({ length: 1_500 }, (_, index) => ({ label: `${KINDS[index % KINDS.length].toUpperCase()} ${letters(index * 37)} #${1000 + index}`, kind: KINDS[index % KINDS.length] }));

const transactions: ImportBatch["transactions"] = [];
const add = (account: string, on: string, units: number, label: string, kind: ImportBatch["transactions"][number]["kind"] = "spending", category?: string[]) =>
  transactions.push({ id: String(100_000_000 + transactions.length), account, asset: CAD, on, units: Math.round(units * 100) / 100, kind, label, category });

for (let index = 0; index < COUNT * 0.08; index += 1) add("plaid:card", day(Math.floor(random() * DAYS)), -(2 + random() * 9), `TIM HORTONS #${1000 + Math.floor(random() * 400)}`);
for (let index = 0; index < COUNT * 0.08; index += 1) add("plaid:card", day(Math.floor(random() * DAYS)), -(20 + random() * 180), `LOBLAWS ${1000 + Math.floor(random() * 50)}`, "spending", ["Food", "Groceries"]);
for (let index = 0; index < 400; index += 1) {
  const [amount, ago] = [100 + index * 3 + random(), 3 + Math.floor(random() * (DAYS - 10))];
  add("plaid:bank", day(ago), -amount, "TFR-TO 5524");
  add("plaid:card", day(ago - 1), amount, "PAYMENT RECEIVED THANK YOU");
}
while (transactions.length < COUNT) {
  const shop = pick(shops);
  add(pick(["plaid:card", "plaid:card", "plaid:bank", "plaid:line"]), day(Math.floor(random() * DAYS)), -(3 + random() * 150), shop.label, "spending", random() < 0.7 ? [shop.kind] : undefined);
}

const [person] = (await pool.query(`select id from ${createLogin(pool, DATABASE_URL).usersTable} where email = $1`, [email])).rows as { id: string }[];
if (!person) throw new Error("Sign up first");
await addPerson(database, person.id);
await writeBatch(database, person.id, {
  source: LUNCH_MONEY, balances: [], transactions,
  accounts: [
    { id: "plaid:bank", name: "Everyday chequing", kind: "chequing" }, { id: "plaid:card", name: "Rewards card", kind: "credit_card" },
    { id: "plaid:line", name: "Line of credit", kind: "line_of_credit" },
  ],
});
await database.asUser(person.id, async (db, spaceId) => {
  const plan = createDefaultPlan();
  const [needs, wants] = plan.categories;
  plan.incomeItems = [{ id: "pay", label: "Pay", amount: 6_000, sortOrder: 0 }];
  plan.budgetItems = [
    { id: "groceries", label: "Groceries", amount: 700, categoryId: needs.id, sortOrder: 0 },
    { id: "dining", label: "Dining out", amount: 300, categoryId: wants.id, sortOrder: 0 },
    { id: "shopping", label: "Shopping", amount: 200, categoryId: wants.id, sortOrder: 1 },
    { id: "lunchmoney-plaid:line", label: "Line of credit", amount: 250, categoryId: needs.id, sortOrder: 1, debt: { balance: 4_000, annualRate: 8, repayment: { kind: "interest", extra: 0, everyMonths: 1 } } },
  ];
  const revision = (await loadState(db, spaceId, false))?.revision ?? 0;
  await saveState(db, spaceId, { currentPlan: plan }, { revision, today: day(0) });
  const items = Object.fromEntries((await db.query<{ id: string; label: string; category_id: string }>("select id, label, category_id from plan_items")).map((row) => [row.label, row]));
  // Groceries are sorted already, everything else is waiting
  await db.query("update transactions set plan_item_id = $1, category_id = $2, sorted_by = 'source' where source_category like '%Groceries'", [items.Groceries.id, items.Groceries.category_id]);
});
await pool.query("vacuum analyze");
console.log(`${transactions.length} purchases, ${new Set(transactions.map(({ label }) => label)).size} labels`);
await pool.end();
