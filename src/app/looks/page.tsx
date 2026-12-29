import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Looks · Oversight" };

const LOOKS = [
  { href: "/", name: "Opening", line: "Your month in a sentence, woven in threads", color: "#6e5ff0" },
  { href: "/?view=future", name: "Path", line: "Future as one path you drag through the years", color: "#2fb673" },
  { href: "/dial", name: "Dial", line: "What you keep, from a day to thirty years", color: "#c98516" },
  { href: "/grains", name: "Grains", line: "Your month as sand you can scoop and pour", color: "#f0607a" },
  { href: "/console", name: "Console", line: "Everything on one screen, run by typing", color: "#4a86e8" },
  { href: "/paper", name: "Paper", line: "A newspaper of your money, with future editions", color: "#0ea5a0" },
];

/** Every design exploration in one place. The living logo is at the top left of the first two. */
export default function LooksPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col justify-center px-4 py-10 sm:px-6">
      <h1 className="delight-serif-display text-lg font-semibold tracking-tight">Oversight</h1>
      <ul className="mt-8">
        {LOOKS.map((look) => (
          <li key={look.name}>
            <Link
              href={look.href}
              style={{ "--look": look.color } as React.CSSProperties}
              className="group flex flex-col gap-x-8 rounded-lg py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-baseline sm:justify-between"
            >
              <span className="display-number text-[clamp(2.75rem,min(13vw,11svh),6rem)] font-semibold transition-colors duration-200 group-hover:text-(--look)">
                {look.name}
              </span>
              <span className="text-sm text-muted-foreground transition-colors duration-200 group-hover:text-foreground sm:text-right sm:text-base">
                {look.line}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
