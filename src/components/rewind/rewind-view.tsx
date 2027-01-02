"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { REWIND_EDGES, RewindLoading } from "@/components/rewind/rewind-loading";
import { getToken } from "@/lib/api";
import { localToday } from "@/lib/bank-csv";
import { loadLater } from "@/lib/load-later";
import { pastSource } from "@/lib/past-source";

const Rewind = loadLater(() => import("@/components/rewind/rewind").then((module) => module.Rewind), RewindLoading);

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
      {isIn ? <Rewind source={pastSource} today={localToday()} isSample={false} /> : <RewindLoading />}
    </div>
  );
}
