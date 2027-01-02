import { getBanks, syncBanks } from "@/backend/imports/banks";
import { withDesk } from "@/backend/imports/desk";
import { today } from "@/backend/server";

/** Two years of purchases can take a while the first time. */
export const maxDuration = 60;

/** Brings in what's new at every connected bank. With `?lazy=1`, only where that's worth asking by now. */
export const POST = withDesk(async ({ request, desk, userId }) => {
  const hasChanged = await syncBanks(desk, userId, today(), { isLazy: new URL(request.url).searchParams.get("lazy") === "1" });
  return { hasChanged, state: await getBanks(desk, userId) };
});
