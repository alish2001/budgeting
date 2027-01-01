import { createRemoteSource } from "@/backend/money-source";
import { accountBooks } from "@/lib/account-books";
import type { PastBooks } from "@/lib/assistant/past";
import { forgetWorthHistory } from "@/lib/worth-history";

const source = createRemoteSource();

/** What happened before, as the account has it. */
export const accountPast: PastBooks = {
  list: () => source.pastList(),
  read: ({ accountId, assetId }) => source.past({ accountId, assetId }),
  save: (past) => source.savePast(past),
  remove: ({ accountId, assetId }) => source.removePast({ accountId, assetId }),
  follow: async () => {
    // A loan that's new or paid off changes what the plan owes
    await accountBooks.reread();
    forgetWorthHistory();
  },
};
