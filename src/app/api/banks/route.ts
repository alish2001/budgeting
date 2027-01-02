import { connectBank, getBanks, reviewBank } from "@/backend/imports/banks";
import { withDesk } from "@/backend/imports/desk";
import { isRecord } from "@/lib/budget-normalize";
import type { Banks } from "@/lib/banks";

export const maxDuration = 60;

const NONE: Banks = { isAvailable: false, isTest: false, left: 0, banks: [] };

/** The banks someone connected, and whether they can connect more. */
export const GET = withDesk(({ desk, userId }) => getBanks(desk, userId), () => NONE);

const text = (value: unknown, longest = 200) => (typeof value === "string" && value.trim() ? value.trim().slice(0, longest) : null);

/** Keeps the bank someone just signed in to, and says what accounts it has. */
export const POST = withDesk(async ({ request, desk, userId }) => {
  const body: unknown = await request.json().catch(() => null);
  const publicToken = isRecord(body) ? text(body.publicToken, 500) : null;
  if (!isRecord(body) || !publicToken) return Response.json({ error: "Nothing to connect" }, { status: 400 });
  const accounts = Array.isArray(body.accounts) ? body.accounts.filter(isRecord).slice(0, 100) : [];
  const id = await connectBank(desk, userId, {
    publicToken, name: text(body.name, 80) ?? "Your bank", institutionId: text(body.institutionId),
    accounts: accounts.map(({ name, mask }) => ({ name: text(name) ?? "", mask: text(mask) })),
  });
  // It's connected by now, so a hiccup here only means asking again.
  return { id, review: await reviewBank(desk, userId, id).catch(() => null) };
});
