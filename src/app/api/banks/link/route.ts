import { startLink } from "@/backend/imports/banks";
import { withDesk } from "@/backend/imports/desk";
import { isRecord } from "@/lib/budget-normalize";

/** A pass for Plaid's window: for a new bank, or with `bankId` to sign in to one again. */
export const POST = withDesk(async ({ request, desk, userId }) => {
  const body: unknown = await request.json().catch(() => null);
  return { token: await startLink(desk, userId, isRecord(body) && typeof body.bankId === "string" ? body.bankId : null) };
});
