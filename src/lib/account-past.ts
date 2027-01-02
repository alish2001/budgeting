import { createRemoteSource } from "@/backend/money-source";
import type { PastRef } from "@/backend/past";
import { accountBooks } from "@/lib/account-books";
import type { PastBooks } from "@/lib/assistant/past";
import { forgetWorthHistory } from "@/lib/worth-history";

const source = createRemoteSource();

const toRef = ({ accountId, assetId }: PastRef): PastRef => ({ accountId, assetId });

/** What happened before, as the account has it. */
export const accountPast: PastBooks = {
  list: () => source.pastList(),
  read: ({ accountId, assetId }) => source.past({ accountId, assetId }),
  save: (past) => source.savePast(past),
  remove: ({ accountId, assetId }) => source.removePast({ accountId, assetId }),
  join: ({ from, into }) => source.joinPast({ from: toRef(from), into: toRef(into) }),
  follow: async () => {
    // A loan that's new or paid off changes what the plan owes
    await accountBooks.reread();
    forgetWorthHistory();
  },
};
