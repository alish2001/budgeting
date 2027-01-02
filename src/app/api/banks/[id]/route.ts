import { disconnectBank, getBanks, placeAccounts, reviewBank } from "@/backend/imports/banks";
import { withDesk } from "@/backend/imports/desk";
import { today } from "@/backend/server";
import { isRecord } from "@/lib/budget-normalize";

/** Its accounts, and what each could be here. */
export const GET = withDesk(({ desk, userId, params }) => reviewBank(desk, userId, params.id));

/** Where each account goes: "new", "skip", or the id of the account it's the same as. */
export const PUT = withDesk(async ({ request, desk, userId, params }) => {
  const body: unknown = await request.json().catch(() => null);
  const places = isRecord(body) && isRecord(body.places) ? Object.entries(body.places) : [];
  await placeAccounts(desk, userId, params.id, Object.fromEntries(places.filter((entry): entry is [string, string] => typeof entry[1] === "string")), today());
  return getBanks(desk, userId);
});

/** Ends the connection at Plaid too. What it brought in stays. */
export const DELETE = withDesk(async ({ desk, userId, params }) => {
  await disconnectBank(desk, userId, params.id);
  return getBanks(desk, userId);
});
