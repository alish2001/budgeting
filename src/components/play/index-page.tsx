"use client";

import Link from "next/link";
import { getTintColor } from "@/components/dashboard/lab-visuals";
import { SAMPLES } from "@/components/play/frame";
import { useDesignLanguage } from "@/lib/design-language-context";

const ABOUT: Record<(typeof SAMPLES)[number]["name"], string> = {
  Ask: "Ask in your own words and get something you can move around. Start here.",
  "Loose ends": "It works out what a payment or an account is, and only asks about the rest.",
  Normal: "No budget. Your own usual month is the plan.",
  Sort: "Every purchase is a dot. Say how to split them.",
};
const TINTS = [0.4, 0.62, 0.2, 0.85];

export function PlayIndex() {
  const { designLanguage } = useDesignLanguage();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-4 sm:px-8">
      <Link href="/" className="delight-serif-display self-start rounded-md py-2 text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Oversight
      </Link>
      <div className="flex flex-1 flex-col justify-center py-10">
        <h1 className="text-lg text-muted-foreground sm:text-xl">Four things Oversight could be, to play with</h1>
        <ul className="mt-4">
          {SAMPLES.map(({ href, line, name }, index) => (
            <li key={href}>
              <Link
                href={href}
                className="group block rounded-xl py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-5"
                style={{ "--own": getTintColor(TINTS[index], designLanguage) } as React.CSSProperties}
              >
                <span className="block text-balance text-[clamp(2.25rem,8vw,5rem)] font-semibold leading-[1.02] tracking-[-0.045em] text-[var(--own)] transition-transform duration-300 ease-out group-hover:translate-x-3 motion-reduce:transition-none">
                  {line}
                </span>
                <span className="mt-1.5 block text-base text-muted-foreground sm:text-lg">
                  <span className="font-medium text-foreground">{name}.</span> {ABOUT[name]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <p className="pb-2 text-xs text-muted-foreground">All money here is made up. Nothing is saved, and nothing touches your own plan.</p>
    </main>
  );
}
