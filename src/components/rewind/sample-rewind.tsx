"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { MotionConfig } from "framer-motion";
import { openPageDatabase, type PageSource } from "@/components/rewind/page-database";
import { Rewind } from "@/components/rewind/rewind";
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

const emptySubscribe = () => () => {};

/** Rewind on made-up money, for a site that has no accounts. */
export function SampleRewind() {
  // Nothing here can be drawn ahead of time: it all depends on the day and the database.
  const today = useSyncExternalStore(emptySubscribe, () => localToday(), () => null);
  return (
    <MotionConfig reducedMotion="user">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="font-serif text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">Oversight</Link>
        <h1 className="text-sm text-muted-foreground">Rewind, with made-up money</h1>
      </header>
      <main className="pb-24">{today && <InPage today={today} />}</main>
    </MotionConfig>
  );
}
