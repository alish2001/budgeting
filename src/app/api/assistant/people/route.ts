import { getAccess, listPeople, setAccess } from "@/backend/assistant/access";
import { addPerson } from "@/backend/people";
import { getServer, withUser } from "@/backend/server";
import { isRecord } from "@/lib/budget-normalize";

const NOT_ALLOWED = () => Response.json({ error: "Not allowed" }, { status: 403 });

/** Everyone with an account, for whoever manages the assistant. */
export const GET = withUser(async ({ database, userId }) => {
  if (!(await getAccess(database, userId)).canManage) return NOT_ALLOWED();
  return listPeople(database, getServer()!.login.usersTable);
});

/** Turns it on or off for someone. Who may manage it can't be changed from here. */
export const PUT = withUser(async ({ request, database, userId }) => {
  if (!(await getAccess(database, userId)).canManage) return NOT_ALLOWED();
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.id !== "string" || typeof body.isOn !== "boolean") {
    return Response.json({ error: "Not a change" }, { status: 400 });
  }
  const { id, isOn } = body;
  const { usersTable } = getServer()!.login;
  const known = await database.asSystem((db) => db.query(`select 1 from ${usersTable} where id::text = $1`, [id]));
  if (known.length === 0) return Response.json({ error: "Nobody by that id" }, { status: 404 });
  // Someone who signed up but never opened the site has no profile yet
  await addPerson(database, id);
  await setAccess(database, id, { isOn });
  return { isOn };
});
