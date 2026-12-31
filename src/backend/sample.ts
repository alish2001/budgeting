import { insertRows, type Database } from "@/backend/db";
import type { AccountKind, AssetRef } from "@/backend/imports/batch";
import { findAssets } from "@/backend/imports/write";
import { addPerson } from "@/backend/people";
import { refreshEstimates } from "@/backend/prices/estimates";
import { addMonthsTo } from "@/lib/loan-history";
import { merchantKey } from "@/lib/spending";

/**
 * Ten years of an invented person's money, for trying the backend out. Every
 * name and price here is made up, including the shares, the fund and the coin.
 */
export const SAMPLE_USER = "5a3b1e00-0000-4000-8000-000000000001";
export const SAMPLE_MONTHS = 120;
const SPLIT_MONTH = 88;
const RENEWAL_MONTH = 96;

/** The same numbers every time, so tests and screenshots agree. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cents = (value: number) => Math.round(value * 100) / 100;

interface Shop {
  name: string;
  /** Times a month, and roughly how much. */
  often: number;
  amount: number;
  budget: string[];
  what: string[];
  why: "Need" | "Want";
  who: "Me" | "Us";
  unsure?: boolean;
}

const SHOPS: Shop[] = [
  { name: "Greenleaf Market", often: 5, amount: 68, budget: ["Needs", "Groceries"], what: ["Food", "Groceries", "Supermarket"], why: "Need", who: "Us" },
  { name: "Harbour Fish Co", often: 1, amount: 42, budget: ["Needs", "Groceries"], what: ["Food", "Groceries", "Specialty"], why: "Want", who: "Us" },
  { name: "Night Owl Pizza", often: 1.5, amount: 34, budget: ["Wants", "Eating out"], what: ["Food", "Eating out", "Pizza"], why: "Want", who: "Us" },
  { name: "Koji Ramen", often: 1.2, amount: 46, budget: ["Wants", "Eating out"], what: ["Food", "Eating out", "Ramen"], why: "Want", who: "Us" },
  { name: "Corner Roast", often: 7, amount: 5.8, budget: ["Wants", "Eating out"], what: ["Food", "Coffee"], why: "Want", who: "Me" },
  { name: "Tap Transit", often: 6, amount: 12, budget: ["Needs", "Getting around"], what: ["Getting around", "Transit"], why: "Need", who: "Me" },
  { name: "Lakeshore Fuel", often: 2, amount: 58, budget: ["Needs", "Getting around"], what: ["Getting around", "Car", "Fuel"], why: "Need", who: "Us" },
  { name: "Swift Rides", often: 1.6, amount: 23, budget: ["Wants", "Going out"], what: ["Getting around", "Taxi"], why: "Want", who: "Me" },
  { name: "Northern Hydro", often: 1, amount: 92, budget: ["Needs", "Home"], what: ["Home", "Utilities", "Power"], why: "Need", who: "Us" },
  { name: "Clearline Internet", often: 1, amount: 75, budget: ["Needs", "Home"], what: ["Home", "Utilities", "Internet"], why: "Need", who: "Us" },
  { name: "Birch & Bolt", often: 0.4, amount: 140, budget: ["Wants", "Home things"], what: ["Home", "Furniture"], why: "Want", who: "Us" },
  { name: "Streamhouse", often: 1, amount: 17, budget: ["Wants", "Subscriptions"], what: ["Fun", "Streaming"], why: "Want", who: "Us" },
  { name: "Tidal Gym", often: 1, amount: 54, budget: ["Wants", "Subscriptions"], what: ["Health", "Gym"], why: "Want", who: "Me" },
  { name: "Elm Street Pharmacy", often: 0.8, amount: 31, budget: ["Needs", "Health"], what: ["Health", "Pharmacy"], why: "Need", who: "Me" },
  { name: "Aurora Air", often: 0.16, amount: 640, budget: ["Wants", "Travel"], what: ["Travel", "Flights"], why: "Want", who: "Us" },
  { name: "Lantern Hotels", often: 0.14, amount: 410, budget: ["Wants", "Travel"], what: ["Travel", "Hotels"], why: "Want", who: "Us" },
  { name: "Paper Crane Books", often: 0.7, amount: 28, budget: ["Wants", "Going out"], what: ["Fun", "Books"], why: "Want", who: "Me" },
  { name: "PMT 88213 Kestrel", often: 0.3, amount: 85, budget: ["Wants", "Going out"], what: ["Fun", "Something else"], why: "Want", who: "Me", unsure: true },
];

const CAD: AssetRef = { kind: "currency", symbol: "CAD", name: "Canadian dollar" };
const USD: AssetRef = { kind: "currency", symbol: "USD", name: "US dollar" };
const FUND: AssetRef = { kind: "fund", symbol: "NMAP", name: "Northern Maple Index Fund", quote: "CAD" };
const ROBOTS: AssetRef = { kind: "stock", symbol: "HLCN", name: "Halcyon Robotics", quote: "USD" };
const BONDS: AssetRef = { kind: "fund", symbol: "STDY", name: "Steady Bond Fund", quote: "CAD" };
const COIN: AssetRef = { kind: "crypto", symbol: "ORBT", name: "Orbit", quote: "USD" };

/** Only for a new, empty database: shared prices here are invented. */
export async function addSample(database: Database, today: string, userId = SAMPLE_USER): Promise<void> {
  const random = createRandom(2026);
  const start = addMonthsTo(today, -SAMPLE_MONTHS);
  const monthDay = (month: number, day = 0) => {
    const base = Date.parse(`${addMonthsTo(start, month)}T00:00:00Z`);
    return new Date(base + day * 86_400_000).toISOString().slice(0, 10);
  };

  await addPerson(database, userId);
  const spaceId = await database.asUser(userId, async (_, id) => id);
  const found = await findAssets(database, [CAD, USD, FUND, ROBOTS, BONDS, COIN]);
  const idOf = ({ kind, symbol }: AssetRef) => found.get(`${kind}:${symbol}`)!;

  // -------------------------------------------------------------- market prices
  const prices: { asset_id: string; on_date: string; price: number; source: string }[] = [];
  const weeks = Math.ceil((Date.parse(today) - Date.parse(start)) / (7 * 86_400_000));
  const walk = (asset: AssetRef, from: number, to: number, swing: number, shape: (t: number) => number = () => 0) => {
    let noise = 0;
    for (let week = 0; week <= weeks; week += 1) {
      const t = week / weeks;
      noise = noise * 0.97 + (random() - 0.5) * swing;
      const price = from * (to / from) ** t * Math.exp(noise + shape(t));
      const day = new Date(Date.parse(today) - (weeks - week) * 7 * 86_400_000).toISOString().slice(0, 10);
      prices.push({ asset_id: idOf(asset), on_date: day, price: Number(price.toPrecision(7)), source: "sample" });
    }
  };
  const dip = (at: number, depth: number, width: number) => (t: number) => -depth * Math.exp(-(((t - at) / width) ** 2));
  walk(CAD, 0.752, 0.731, 0.008);
  walk(FUND, 21, 47.5, 0.03, dip(0.34, 0.3, 0.025));
  walk(BONDS, 10.2, 11.1, 0.008, dip(0.62, 0.1, 0.09));
  walk(ROBOTS, 9.5, 131, 0.09, (t) => dip(0.62, 0.65, 0.07)(t) + 0.25 * Math.sin(t * 9));
  walk(COIN, 11, 390, 0.16, (t) => 0.9 * Math.sin(t * 13 + 0.6) + dip(0.63, 0.7, 0.05)(t));
  // Three-for-one, some way in. Prices before it were for the bigger shares.
  const splitOn = monthDay(SPLIT_MONTH);
  for (const row of prices) if (row.asset_id === idOf(ROBOTS) && row.on_date < splitOn) row.price = Number((row.price * 3).toPrecision(7));
  const priceOn = (asset: AssetRef, day: string) =>
    prices.findLast((row) => row.asset_id === idOf(asset) && row.on_date <= day)?.price ??
    prices.find((row) => row.asset_id === idOf(asset))!.price;

  // ------------------------------------------------------------------ accounts
  const account = (name: string, kind: AccountKind, extra: object = {}) => ({
    id: crypto.randomUUID(), space_id: spaceId, name, kind, institution: null, wrapper: null, opened_on: null, closed_on: null, ...extra,
  });
  const chequing = account("Everyday chequing", "chequing", { institution: "Maple Bank", opened_on: start });
  const savings = account("High-interest savings", "savings", { institution: "Tern Savings", opened_on: start });
  const card = account("Maple Rewards card", "credit_card", { institution: "Maple Bank", opened_on: start });
  const tfsa = account("TFSA", "brokerage", { institution: "Birchline", wrapper: "TFSA", opened_on: start });
  const rrsp = account("RRSP", "retirement", { institution: "Birchline", wrapper: "RRSP", opened_on: start });
  const work = account("Work share plan", "brokerage", { institution: "Halcyon Robotics", opened_on: monthDay(30) });
  const wallet = account("Hardware wallet", "wallet", { opened_on: monthDay(26) });
  const student = account("Student line of credit", "line_of_credit", { institution: "Maple Bank", opened_on: start, closed_on: monthDay(52) });
  const home = account("Condo on Birch Lane", "property", { opened_on: monthDay(36) });
  const mortgage = account("Condo mortgage", "mortgage", { institution: "Maple Bank", opened_on: monthDay(36) });
  const car = account("Hatchback", "vehicle", { opened_on: monthDay(62) });
  const carLoan = account("Car loan", "loan", { institution: "Dealer finance", opened_on: monthDay(62) });
  const accounts = [chequing, savings, card, tfsa, rrsp, work, wallet, student, home, mortgage, car, carLoan];

  const balances: object[] = [];
  const balance = (target: { id: string }, asset: string, on: string, units: number) =>
    balances.push({ space_id: spaceId, account_id: target.id, asset_id: asset, on_date: on, units: cents(units), source: "sample" });

  // --------------------------------------------------------------- what happened
  const merchants = SHOPS.map((shop) => ({ id: crypto.randomUUID(), space_id: spaceId, key: merchantKey(shop.name), name: shop.name, shop }));
  const categories = new Map<string, { id: string; space_id: string; parent_id: string | null; name: string; kind: string; color: string; sort_order: number }>();
  const COLORS: Record<string, string> = { Needs: "#6e5ff0", Wants: "#f0607a" };
  for (const { budget } of SHOPS) {
    budget.forEach((name, index) => {
      const key = budget.slice(0, index + 1).join("/");
      if (categories.has(key)) return;
      categories.set(key, {
        id: crypto.randomUUID(), space_id: spaceId, name, kind: "spend", color: COLORS[budget[0]], sort_order: categories.size,
        parent_id: index ? categories.get(budget.slice(0, index).join("/"))!.id : null,
      });
    });
  }
  const lines: object[] = [];
  const line = (
    target: { id: string }, asset: AssetRef | string, on: string, units: number, kind: string, label: string, extra: object = {},
  ) => {
    if (on > today) return 0;
    lines.push({
      id: crypto.randomUUID(), space_id: spaceId, account_id: target.id, asset_id: typeof asset === "string" ? asset : idOf(asset),
      on_date: on, units, kind, label, unit_price: null, event_id: null, merchant_id: null, category_id: null, ...extra,
    });
    return units;
  };
  const buy = (target: { id: string }, asset: AssetRef, on: string, dollars: number, event: string) => {
    const price = priceOn(asset, on);
    const rate = asset.quote === "USD" ? priceOn(CAD, on) : 1;
    line(target, asset, on, Number(((dollars * rate) / price).toFixed(6)), "trade", `Bought ${asset.symbol}`, { unit_price: price, event_id: event });
  };

  let inChequing = 2600;
  let inSavings = 14_000;
  let owedStudent = 18_400;
  const mortgagePayment = (month: number) => (month < RENEWAL_MONTH ? 797 : 921);
  for (let month = 0; month < SAMPLE_MONTHS; month += 1) {
    const at = (day: number) => monthDay(month, day);
    const spend = (target: { id: string }, on: string, amount: number, kind: string, label: string, extra = {}) => {
      if (target === chequing) inChequing += line(target, CAD, on, cents(amount), kind, label, extra);
      else line(target, CAD, on, cents(amount), kind, label, extra);
    };
    const pay = 2050 * 1.034 ** (month / 12) * (month > 54 ? 1.22 : 1);
    spend(chequing, at(1), pay, "income", "Halcyon Robotics payroll");
    spend(chequing, at(15), pay, "income", "Halcyon Robotics payroll");
    if (month < 36) spend(chequing, at(2), -1240, "spending", "Rent", { category_id: categories.get("Needs/Home")!.id });

    let owedCard = 0;
    for (const { id, shop } of merchants) {
      if (shop.name === "Lakeshore Fuel" && month < 62) continue;
      const times = Math.floor(shop.often) + (random() < shop.often % 1 ? 1 : 0);
      for (let time = 0; time < times; time += 1) {
        const amount = cents(shop.amount * 1.028 ** (month / 12) * (0.7 + random() * 0.7) * 0.86);
        const on = at(shop.often === 1 ? 6 : 1 + Math.floor(random() * 26));
        const used = line(card, CAD, on, -amount, "spending", shop.name, {
          merchant_id: id, category_id: categories.get(shop.budget.join("/"))!.id,
        });
        owedCard -= used;
      }
    }
    const paid = at(27);
    if (paid <= today) {
      const event = crypto.randomUUID();
      spend(chequing, paid, -owedCard, "transfer", "Card payment", { event_id: event });
      line(card, CAD, paid, cents(owedCard), "transfer", "Payment, thank you", { event_id: event });
    }

    // Every month some goes into the fund, wherever there is room.
    const invest = month < 36 ? 430 : month < 62 ? 640 : 1150;
    for (const [target, asset, share] of [[tfsa, FUND, 0.55], [rrsp, FUND, 0.25], [rrsp, BONDS, 0.2]] as const) {
      const event = crypto.randomUUID();
      if (at(3) > today) break;
      spend(chequing, at(3), -invest * share, "transfer", `To ${target.name}`, { event_id: event });
      buy(target, asset, at(3), invest * share, event);
    }
    if (month % 3 === 0 && month >= 30) buy(work, ROBOTS, at(10), 520, crypto.randomUUID());
    if (month === 40) buy(tfsa, ROBOTS, at(12), 1900, crypto.randomUUID());
    if (month === 75) buy(rrsp, ROBOTS, at(12), 2600, crypto.randomUUID());
    if (month === 26) buy(wallet, COIN, at(9), 1500, crypto.randomUUID());
    if (month === 77) buy(wallet, COIN, at(9), 2200, crypto.randomUUID());
    if (month === 96) {
      const held = lines.reduce<number>((sum, row) => {
        const { account_id, units } = row as { account_id: string; units: number };
        return account_id === wallet.id ? sum + units : sum;
      }, 0);
      line(wallet, COIN, at(5), -Number((held * 0.3).toFixed(6)), "trade", "Sold ORBT", { unit_price: priceOn(COIN, at(5)) });
    }
    if (month >= 36) spend(chequing, at(4), (-mortgagePayment(month) * 26) / 12, "transfer", "Mortgage payment");
    if (month >= 62) spend(chequing, at(4), -498, "transfer", "Car loan payment");
    if (month < 52) {
      const interest = (owedStudent * 0.0645) / 12;
      const chunk = month % 6 === 5 || month === 51 ? (month === 51 ? owedStudent : 1700) : 0;
      spend(chequing, at(8), -Math.min(interest, 200), "interest", "Line of credit interest");
      if (chunk) inSavings -= chunk;
      owedStudent = Math.max(0, owedStudent - chunk);
      balance(student, idOf(CAD), at(20), -owedStudent);
    }

    // What's left over goes to savings, or comes back from it.
    const sweep = cents(inChequing - 2600 - random() * 900);
    const event = crypto.randomUUID();
    if (at(28) <= today) {
      spend(chequing, at(28), -sweep, "transfer", sweep > 0 ? "To savings" : "From savings", { event_id: event });
      inSavings += sweep;
    }
    const rate = month < 60 ? 0.0145 : month < 96 ? 0.0425 : 0.0315;
    inSavings += (inSavings * rate) / 12;
    if (month === 35) inSavings -= 52_000;
    if (at(29) <= today) balance(savings, idOf(CAD), at(29), inSavings);
  }
  // The only thing known about chequing is today's balance; its past is worked out.
  balance(chequing, idOf(CAD), today, inChequing);
  const owedNow = lines.reduce<number>((sum, row) => {
    const { account_id, units } = row as { account_id: string; units: number };
    return account_id === card.id ? sum + units : sum;
  }, 0);
  balance(card, idOf(CAD), today, owedNow);

  // -------------------------------------------------------------- home and car
  const condo = { id: crypto.randomUUID(), owner_id: spaceId, kind: "property", name: "Condo on Birch Lane", quote: "CAD" };
  const hatchback = { id: crypto.randomUUID(), owner_id: spaceId, kind: "vehicle", name: "Hatchback", quote: "CAD" };
  const own = [
    { asset_id: condo.id, on_date: monthDay(36), price: 398_000, source: "What it cost" },
    { asset_id: condo.id, on_date: monthDay(68), price: 571_000, source: "Appraisal" },
    { asset_id: condo.id, on_date: monthDay(112), price: 524_000, source: "Appraisal" },
    { asset_id: hatchback.id, on_date: monthDay(62), price: 31_800, source: "What it cost" },
  ];
  line(home, condo.id, monthDay(36), 1, "opening", "Bought the condo", { unit_price: 398_000 });
  line(car, hatchback.id, monthDay(62), 1, "opening", "Bought the car", { unit_price: 31_800 });

  const tags = new Map<string, { id: string; space_id: string; angle: string; parent_id: string | null; name: string }>();
  const tagId = (angle: string, path: string[]): string => {
    const key = `${angle}/${path.join("/")}`;
    if (!tags.has(key)) {
      const parent = path.length > 1 ? tagId(angle, path.slice(0, -1)) : null;
      tags.set(key, { id: crypto.randomUUID(), space_id: spaceId, angle, parent_id: parent, name: path.at(-1)! });
    }
    return tags.get(key)!.id;
  };
  const merchantTags = merchants.flatMap(({ id, shop }) =>
    [tagId("what", shop.what), tagId("why", [shop.why]), tagId("who", [shop.who])].map((tag_id) => ({
      space_id: spaceId, merchant_id: id, tag_id, made_by: "ai", is_unsure: shop.unsure === true,
      reason: shop.unsure ? "The name on the statement doesn’t say what it is" : null,
    })));

  await database.asSystem(async (db) => {
    await insertRows(db, "prices", { asset_id: "uuid", on_date: "date", price: "numeric", source: "text" }, prices, "on conflict do nothing");
    await db.query("insert into asset_splits (asset_id, on_date, ratio) values ($1, $2, 3) on conflict do nothing", [idOf(ROBOTS), splitOn]);
    await db.query(
      `insert into products (kind, institution, name, facts, checked_on) values
         ('credit_card', 'Maple Bank', 'Maple Rewards card', $1::jsonb, $2) on conflict do nothing`,
      [JSON.stringify({ yearlyFee: 120, purchaseRate: 20.99, rewards: { groceries: 3, travel: 2, everythingElse: 1 } }), today]);
  });
  await database.asUser(userId, async (db) => {
    const uuidRow = { id: "uuid", space_id: "uuid" };
    await insertRows(db, "accounts",
      { ...uuidRow, name: "text", institution: "text", kind: "text", wrapper: "text", opened_on: "date", closed_on: "date" }, accounts);
    await db.query("update accounts set product_id = (select id from products where name = 'Maple Rewards card') where id = $1", [card.id]);
    await insertRows(db, "assets", { id: "uuid", owner_id: "uuid", kind: "text", name: "text", quote: "text" }, [condo, hatchback]);
    await insertRows(db, "prices", { asset_id: "uuid", on_date: "date", price: "numeric", source: "text" }, own);
    await insertRows(db, "price_rules", { asset_id: "uuid", method: "text", annual_rate: "numeric" }, [
      { asset_id: condo.id, method: "growth", annual_rate: 3.1 }, { asset_id: hatchback.id, method: "growth", annual_rate: -15 },
    ]);
    await insertRows(db, "account_rates", { space_id: "uuid", account_id: "uuid", starts_on: "date", annual_rate: "numeric" }, [
      [savings, 0, 1.45], [savings, 60, 4.25], [savings, 96, 3.15], [card, 0, 20.99], [student, 0, 6.45],
      [mortgage, 36, 2.89], [mortgage, RENEWAL_MONTH, 4.79], [carLoan, 62, 5.9],
    ].map(([target, month, annual_rate]) => ({
      space_id: spaceId, account_id: (target as { id: string }).id, starts_on: monthDay(month as number), annual_rate,
    })));
    await insertRows(db, "loan_terms", {
      space_id: "uuid", account_id: "uuid", principal: "numeric", started_on: "date",
      compounds_per_year: "int", secured_by: "uuid",
    }, [
      { space_id: spaceId, account_id: mortgage.id, principal: 338_000, started_on: monthDay(36), compounds_per_year: 2, secured_by: condo.id },
      { space_id: spaceId, account_id: carLoan.id, principal: 25_800, started_on: monthDay(62), compounds_per_year: 12, secured_by: hatchback.id },
    ]);
    await insertRows(db, "loan_payments",
      { space_id: "uuid", account_id: "uuid", starts_on: "date", payment: "numeric", payments_per_year: "int" }, [
        [mortgage, 36, mortgagePayment(36), 26], [mortgage, RENEWAL_MONTH, mortgagePayment(RENEWAL_MONTH), 26], [carLoan, 62, 498, 12],
      ].map(([target, month, payment, payments_per_year]) => ({
        space_id: spaceId, account_id: (target as { id: string }).id, starts_on: monthDay(month as number), payment, payments_per_year,
      })));
    await insertRows(db, "categories",
      { ...uuidRow, parent_id: "uuid", name: "text", kind: "text", color: "text", sort_order: "int" }, [...categories.values()]);
    await insertRows(db, "merchants", { ...uuidRow, key: "text", name: "text" }, merchants.map(({ id, space_id, key, name }) => ({ id, space_id, key, name })));
    await insertRows(db, "balances",
      { space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", source: "text" }, balances);
    await insertRows(db, "transactions", {
      ...uuidRow, account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", kind: "text", label: "text",
      unit_price: "numeric", event_id: "uuid", merchant_id: "uuid", category_id: "uuid",
    }, lines);
    await insertRows(db, "tags", { ...uuidRow, angle: "text", parent_id: "uuid", name: "text" }, [...tags.values()]);
    await insertRows(db, "merchant_tags",
      { space_id: "uuid", merchant_id: "uuid", tag_id: "uuid", made_by: "text", is_unsure: "boolean", reason: "text" }, merchantTags);
    await refreshEstimates(db, today);
  });
}
