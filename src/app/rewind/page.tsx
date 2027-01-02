"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { createRemoteSource } from "@/backend/money-source";
import { openPageDatabase, type PageSource } from "@/components/rewind/page-database";
import { Rewind } from "@/components/rewind/rewind";
import { RewindLoading } from "@/components/rewind/rewind-loading";
import { getToken } from "@/lib/api";
import { HAS_BACKEND } from "@/lib/has-backend";
import { localToday } from "@/lib/bank-csv";

const STEPS = ["Starting a database in this page", "Making up ten years of money", "Working out net worth"];

function InPage({ today }: { today: string }) {
  const [step, setStep] = useState(0);
  const [source, setSource] = useState<PageSource | null>(null);

  useEffect(() => {
    const { source: opened, close } = openPageDatabase((next) => {
      setStep(next);
      if (next === STEPS.length - 1) setSource(opened);
    });
    return close;
  }, []);

  if (source) return <Rewind source={source} today={today} isSample />;
  return (
    <div role="status" className="grid min-h-[70svh] place-content-center gap-5 px-5 text-center">
      <span aria-hidden className="mx-auto size-14 animate-spin rounded-full border-2 border-muted border-t-foreground [animation-duration:1.4s] motion-reduce:animate-none" />
      <p className="text-sm text-muted-foreground">{STEPS[step]}</p>
    </div>
  );
}

function SignedIn({ today }: { today: string }) {
  const source = useMemo(() => createRemoteSource(), []);
  const router = useRouter();
  // Checking can take seconds when the server was asleep, so the page shows its outline meanwhile
  const [isIn, setIsIn] = useState(false);

  useEffect(() => {
    getToken().then(
      (token) => (token ? setIsIn(true) : router.replace("/sign-in?next=/rewind")),
      // Rewind says so itself when the server can't be reached
      () => setIsIn(true),
    );
  }, [router]);

  return isIn ? <Rewind source={source} today={today} isSample={false} /> : <RewindLoading />;
}

const emptySubscribe = () => () => {};

export default function RewindPage() {
  // Nothing here can be drawn ahead of time: it all depends on the day and the database.
  const today = useSyncExternalStore(emptySubscribe, () => localToday(), () => null);
  return (
    <MotionConfig reducedMotion="user">
      <header className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5 sm:px-8">
        <Link href="/" className="font-serif text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">Oversight</Link>
        <span className="text-sm text-muted-foreground">{HAS_BACKEND ? "Rewind" : "Rewind, with made-up money"}</span>
      </header>
      {HAS_BACKEND ? (today ? <SignedIn today={today} /> : <RewindLoading />) : today && <InPage today={today} />}
    </MotionConfig>
  );
}
