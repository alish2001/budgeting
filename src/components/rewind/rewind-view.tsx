"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createRemoteSource, type MoneySource } from "@/backend/money-source";
import { REWIND_EDGES, RewindLoading } from "@/components/rewind/rewind-loading";
import { accountBooks } from "@/lib/account-books";
import { getToken } from "@/lib/api";
import { localToday } from "@/lib/bank-csv";
import { loadLater } from "@/lib/load-later";

const Rewind = loadLater(() => import("@/components/rewind/rewind").then((module) => module.Rewind), RewindLoading);

const remote = createRemoteSource();
/** What was waiting to be saved goes first, and the plan hears what changed: a loan can be new or paid off. */
const inStep = <Input,>(change: (input: Input) => Promise<void>) => async (input: Input) => {
  await accountBooks.finish().catch(() => undefined);
  await change(input);
  await accountBooks.reread().catch(() => undefined);
};
const source: MoneySource = { ...remote, savePast: inStep(remote.savePast), removePast: inStep(remote.removePast) };

/** Rewind inside the dashboard, for whoever is signed in. */
export function RewindView() {
  const router = useRouter();
  // Checking can take seconds when the server was asleep, so the page shows its outline meanwhile
  const [isIn, setIsIn] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    getToken().then(
      (token) => {
        if (!isCurrent) return;
        if (token) setIsIn(true);
        else router.replace("/sign-in?next=/rewind");
      },
      // Rewind says so itself when the server can't be reached
      () => isCurrent && setIsIn(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [router]);

  return (
    <div className={REWIND_EDGES}>
      {isIn ? <Rewind source={source} today={localToday()} isSample={false} /> : <RewindLoading />}
    </div>
  );
}
