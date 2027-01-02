import { createRemoteSource, type MoneySource } from "@/backend/money-source";
import { accountBooks } from "@/lib/account-books";

const remote = createRemoteSource();

/** What was waiting to be saved goes first, and the plan hears what changed: a loan can be new or paid off. */
const inStep = <Input,>(change: (input: Input) => Promise<void>) => async (input: Input) => {
  await accountBooks.finish().catch(() => undefined);
  await change(input);
  await accountBooks.reread().catch(() => undefined);
};

/** What the account knows about the past, for forms in the dashboard: they and the plan never disagree. */
export const pastSource: MoneySource = {
  ...remote, savePast: inStep(remote.savePast), removePast: inStep(remote.removePast), joinPast: inStep(remote.joinPast),
};
