import type { Database } from "@/backend/db";

/** In millionths of a US dollar, for one month. */
export interface Limits {
  person: number;
  everyone: number;
}

const DOLLAR = 1_000_000;

/** ASSISTANT_PERSON_LIMIT and ASSISTANT_TOTAL_LIMIT, in US dollars a month. Low until someone says otherwise. */
export function readLimits(settings: Record<string, string | undefined> = process.env): Limits {
  const read = (value: string | undefined, usual: number) => {
    const dollars = value === undefined || value.trim() === "" ? usual : Number(value);
    // A typo must not mean "no limit"
    return Number.isFinite(dollars) && dollars >= 0 ? Math.round(dollars * DOLLAR) : 0;
  };
  return { person: read(settings.ASSISTANT_PERSON_LIMIT, 5), everyone: read(settings.ASSISTANT_TOTAL_LIMIT, 10) };
}

export interface Access {
  isOn: boolean;
  canManage: boolean;
}

export async function getAccess(database: Database, userId: string): Promise<Access> {
  const [row] = await database.asSystem((db) =>
    db.query<{ is_on: boolean; can_manage: boolean }>("select is_on, can_manage from assistant_access where user_id = $1", [userId]));
  return { isOn: row?.is_on ?? false, canManage: row?.can_manage ?? false };
}

export async function setAccess(database: Database, userId: string, access: Partial<Access>): Promise<void> {
  await database.asSystem((db) =>
    db.query(
      `insert into assistant_access (user_id, is_on, can_manage) values ($1, coalesce($2, false), coalesce($3, false))
       on conflict (user_id) do update set is_on = coalesce($2, assistant_access.is_on),
         can_manage = coalesce($3, assistant_access.can_manage), changed_at = now()`,
      [userId, access.isOn ?? null, access.canManage ?? null]));
}

export type Refusal = "off" | "person" | "everyone";

const THIS_MONTH = "at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'";

/**
 * Books the most a request could cost before it's made. One at a time, so requests that
 * arrive together can't each think there's room. Returns the booking, or why not.
 */
export function book(
  database: Database, userId: string, { model, most, limits }: { model: string; most: number; limits: Limits },
): Promise<{ id: string } | { refused: Refusal }> {
  return database.asSystem(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('assistant_usage'))");
    const [access] = await db.query("select 1 from assistant_access where user_id = $1 and is_on", [userId]);
    if (!access) return { refused: "off" };
    const [spent] = await db.query<{ everyone: string; person: string }>(
      `select coalesce(sum(cost_micros), 0)::text as everyone,
              coalesce(sum(cost_micros) filter (where user_id = $1), 0)::text as person
         from assistant_usage where ${THIS_MONTH}`, [userId]);
    if (Number(spent.everyone) + most > limits.everyone) return { refused: "everyone" };
    if (Number(spent.person) + most > limits.person) return { refused: "person" };
    const [row] = await db.query<{ id: string }>(
      "insert into assistant_usage (user_id, model, cost_micros) values ($1, $2, $3) returning id", [userId, model, Math.ceil(most)]);
    return { id: row.id };
  });
}

/** Replaces the booking with what it really came to. */
export async function settle(
  database: Database, id: string, { input, output, cost }: { input: number; output: number; cost: number },
): Promise<void> {
  await database.asSystem((db) =>
    db.query("update assistant_usage set input_tokens = $2, output_tokens = $3, cost_micros = $4 where id = $1",
      [id, input, output, Math.ceil(cost)]));
}

/** For what's paid by the minute: never more than what was booked. */
export async function settleByTime(
  database: Database, { userId, id, aMinute }: { userId: string; id: string; aMinute: number },
): Promise<void> {
  await database.asSystem((db) =>
    db.query(
      `update assistant_usage set cost_micros = least(cost_micros, ceil(extract(epoch from now() - at) / 60 * $3::numeric)::bigint)
        where id = $1 and user_id = $2 and input_tokens is null`, [id, userId, aMinute]));
}

export interface PersonWithAccess extends Access {
  id: string;
  name: string;
  email: string;
  /** This month, in US dollars. */
  spent: number;
}

/** Everyone with an account, for whoever manages the assistant. */
export function listPeople(database: Database, usersTable: string): Promise<PersonWithAccess[]> {
  return database.asSystem(async (db) => {
    const rows = await db.query<{ id: string; name: string | null; email: string; is_on: boolean; can_manage: boolean; spent: string }>(
      `select u.id::text as id, u.name, u.email, coalesce(a.is_on, false) as is_on, coalesce(a.can_manage, false) as can_manage,
              coalesce((select sum(cost_micros) from assistant_usage where user_id::text = u.id::text and ${THIS_MONTH}), 0)::text as spent
         from ${usersTable} u left join assistant_access a on a.user_id::text = u.id::text
        order by coalesce(a.is_on, false) desc, u.email limit 500`);
    return rows.map((row) => ({
      id: row.id, name: row.name ?? "", email: row.email, isOn: row.is_on, canManage: row.can_manage, spent: Number(row.spent) / DOLLAR,
    }));
  });
}
