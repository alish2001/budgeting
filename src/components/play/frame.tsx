"use client";

import Link from "next/link";
import { MotionConfig } from "framer-motion";
import { cn } from "@/lib/utils";

export const SAMPLES = [
  { href: "/play/ask", name: "Ask", line: "Can I buy this?" },
  { href: "/play/loose-ends", name: "Loose ends", line: "What is this, even?" },
  { href: "/play/normal", name: "Normal", line: "Is this a normal month?" },
  { href: "/play/sort", name: "Sort", line: "Show it to me another way" },
] as const;

/** What the samples share: the way back, the way to the others, and what isn't real. */
export function PlayFrame({
  name,
  real,
  children,
  className,
}: {
  name: (typeof SAMPLES)[number]["name"];
  /** Which parts really work here, and which are written in advance. */
  real: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-dvh flex-col">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <Link href="/play" className="delight-serif-display rounded-md text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Oversight
          </Link>
          <nav aria-label="Samples" className="-mr-2 flex overflow-x-auto">
            {SAMPLES.map((sample) => (
              <Link
                key={sample.href}
                href={sample.href}
                aria-current={sample.name === name ? "page" : undefined}
                className={cn(
                  "flex min-h-11 shrink-0 items-center rounded-full px-2 text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:px-3",
                  sample.name === name ? "font-semibold" : "text-muted-foreground",
                )}
              >
                {sample.name}
              </Link>
            ))}
          </nav>
        </header>
        <main className={cn("mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 sm:px-8", className)}>{children}</main>
        <footer className="mx-auto w-full max-w-6xl px-5 pb-6 pt-8 text-xs leading-relaxed text-muted-foreground sm:px-8">
          A sample with made-up money. {real}
        </footer>
      </div>
    </MotionConfig>
  );
}
