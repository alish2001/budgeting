import { withUser } from "@/backend/server";
import { isRecord } from "@/lib/budget-normalize";

export const POST = withUser(async ({ database, userId, request }) => {
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return new Response(null, { status: 400 });
  const { snapshot, part, parts, payload, revision } = body;
  if (typeof snapshot !== "string" || !/^[a-f0-9]{64}$/.test(snapshot) ||
      typeof part !== "number" || !Number.isInteger(part) || part < 0 ||
      typeof parts !== "number" || !Number.isInteger(parts) || parts > 200 || part >= parts ||
      typeof payload !== "string" || payload.length > 128000) return new Response(null, { status: 400 });
  return database.asUser(userId, async (db, spaceId) => {
    const [plan] = await db.query<{ fresh_from: number | null }>("select fresh_from from plans where is_current for share");
    if (plan?.fresh_from && (typeof revision !== "number" || revision < plan.fresh_from)) return new Response(null, { status: 409 });
    await db.query(`insert into browser_recovery(space_id,snapshot,part,parts,payload)
      values ($1,$2,$3,$4,$5) on conflict do nothing`, [spaceId, snapshot, part, parts, payload]);
    const [verified] = await db.query("select 1 from browser_recovery where snapshot=$1 and part=$2 and parts=$3 and payload=$4",
      [snapshot, part, parts, payload]);
    return verified ? { snapshot, part } : new Response(null, { status: 409 });
  });
});

export const GET = withUser(({ database, userId, request }) => database.asUser(userId, async db => {
  const params = new URL(request.url).searchParams;
  const snapshot = params.get("snapshot");
  if (!snapshot) return db.query("select snapshot, max(parts) as parts from browser_recovery group by snapshot having count(*)=max(parts)");
  const [row] = await db.query("select payload from browser_recovery where snapshot=$1 and part=$2", [snapshot, Number(params.get("part"))]);
  return row ?? new Response(null, { status: 404 });
}));
