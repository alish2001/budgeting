"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { PlayFrame } from "@/components/play/frame";
import { Slider } from "@/components/ui/slider";
import { useDesignLanguage } from "@/lib/design-language-context";
import { addMonths, monthName } from "@/lib/lab";
import { LEDGER, SAMPLE_TODAY } from "@/lib/play/ledger";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

/** What each answer adds to the year ahead, month by month from January. */
type Year = number[];

interface Clue {
  from: string;
  says: string;
}

interface Answer {
  say: string;
  /** What the app writes down. */
  learned: string;
  year: Year;
}

interface LooseEnd {
  id: string;
  seen: string;
  amount: string;
  guess: string;
  why: string;
  clues: Clue[];
  answers: Answer[];
}

/** One colour for each question. What it taught keeps it. */
const TINTS = [0.4, 0.62, 0.2, 0.85];

const MONTHS_AHEAD = 12;
const NONE: Year = Array(MONTHS_AHEAD).fill(0);
const every = (amount: number, count = MONTHS_AHEAD): Year => NONE.map((_, index) => (index < count ? amount : 0));
const only = (month: number, amount: number): Year => NONE.map((_, index) => (index === month ? amount : 0));

const CREDIT_LINE = 11_400;
/** Rent, bills and subscriptions: what the bank shows plainly. */
const KNOWN = every(2285);

const LOOSE_ENDS: LooseEnd[] = [
  {
    id: "affirm",
    seen: "AFFIRM PAY 7F3K",
    amount: "$62.42, three times since October",
    guess: "A rowing machine, paid off over a year.",
    why: "Your bank only shows the payments. The receipt in your email has the rest.",
    clues: [
      { from: "Bank", says: "$62.42 on October 9, November 9 and December 9" },
      { from: "Email, October 9", says: "“Your plan: $749.04, 12 payments of $62.42, 0% APR”" },
    ],
    answers: [
      { say: "That’s it", learned: "Rowing machine: $561.78 to go, done in September, no interest", year: every(62.42, 9) },
      { say: "No, something else", learned: "Affirm: $62.42 a month, to look at again", year: NONE },
    ],
  },
  {
    id: "credit",
    seen: "STUDENT LINE OF CREDIT",
    amount: `${formatWholeMoney(CREDIT_LINE)} owed`,
    guess: "Interest of about 6.2% a year.",
    why: "The bank connection gives a balance and no rate. Your last interest charge gives it away.",
    clues: [
      { from: "Bank", says: "Balance of $11,400.00" },
      { from: "Bank, December 1", says: "“Interest $58.90”, which is 6.2% a year on that balance" },
    ],
    answers: [],
  },
  {
    id: "park",
    seen: "E-TRANSFER J PARK",
    amount: "$180 on the 3rd of every month",
    guess: "No idea. Only you’d know this one.",
    why: "There’s a name and an amount, and nothing in your email about it.",
    clues: [{ from: "Bank", says: "$180.00 to J Park, every month since May" }],
    answers: [
      { say: "Parking spot", learned: "Parking spot from J Park: $180 a month", year: every(180) },
      { say: "Paying them back", learned: "Paying J Park back: $180 a month until April", year: every(180, 4) },
      { say: "It’s stopped now", learned: "J Park: finished", year: NONE },
    ],
  },
  {
    id: "card",
    seen: "SKYWARD RESERVE CARD",
    amount: "Opened in March",
    guess: "It has a yearly fee, due in March.",
    why: "What a card costs is the same for everyone who has it, so it’s looked up once and remembered.",
    clues: [
      { from: "Bank, March 14", says: "“Annual fee $399.00”" },
      { from: "Card’s own page", says: "$399 a year, lounge visits, no fee abroad" },
    ],
    answers: [
      { say: "Keeping it", learned: "Skyward Reserve: $399 in March", year: only(2, 399) },
      { say: "Remind me in February", learned: "Skyward Reserve: a reminder on February 14, before the $399", year: only(2, 399) },
    ],
  },
];

const SORTED_ALONE = [
  `${LEDGER.length} purchases, from ${new Set(LEDGER.map(({ shop }) => shop.name)).size} shops`,
  "Card payments that aren’t spending",
  "Rent, bills and three subscriptions",
];

export function LooseEndsSample() {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  /** 0 before starting, then 1 to 3 while reading, then the questions. */
  const [read, setRead] = useState(0);
  const [learned, setLearned] = useState<Answer[]>([]);
  const [rate, setRate] = useState(6.2);
  const isReading = read > 0 && read <= SORTED_ALONE.length;
  const isAsking = read > SORTED_ALONE.length;
  const looseEnd = isAsking ? LOOSE_ENDS[learned.length] : undefined;
  const colors = TINTS.map((tint) => getTintColor(tint, designLanguage));
  const color = colors[learned.length] ?? colors[0];

  useEffect(() => {
    if (!isReading) return;
    const timer = window.setTimeout(() => setRead(read + 1), reduceMotion ? 300 : 950);
    return () => window.clearTimeout(timer);
  }, [isReading, read, reduceMotion]);

  const interest = (CREDIT_LINE * rate) / 100 / 12;
  const answers: Answer[] =
    looseEnd?.id === "credit"
      ? [
          { say: `${rate}% is right`, learned: `Line of credit: ${rate}%, about ${formatWholeMoney(interest)} a month in interest`, year: every(interest) },
          { say: "Not sure", learned: "Line of credit: the rate, to look at again", year: NONE },
        ]
      : (looseEnd?.answers ?? []);

  const layers = useMemo(() => [KNOWN, ...learned.map(({ year }) => year)], [learned]);
  const monthly = layers.reduce((total, year) => total + year.reduce((sum, amount) => sum + amount, 0), 0) / MONTHS_AHEAD;
  const isDone = isAsking && !looseEnd;

  return (
    <PlayFrame name="Loose ends" real="The bank lines, emails and the AI’s guesses are all written in advance. Nothing here reads a real account or inbox.">
      {read === 0 ? (
        <div className="flex flex-1 flex-col justify-center py-10">
          <h1 className="max-w-4xl text-balance text-[clamp(2.75rem,9vw,5.5rem)] font-semibold leading-[0.98] tracking-[-0.045em]">
            Connect once. Answer four things.
          </h1>
          <p className="mt-5 max-w-xl text-pretty text-lg text-muted-foreground sm:text-xl">
            No budget to set up. It works out what it can, shows you why, and only asks about the rest.
          </p>
          <button
            type="button"
            onClick={() => setRead(1)}
            className="mt-8 min-h-14 self-start rounded-full bg-primary px-8 text-lg font-medium text-primary-foreground outline-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring"
          >
            Use the made-up accounts
          </button>
        </div>
      ) : (
        <div className="grid flex-1 content-start gap-x-16 gap-y-5 pt-1 sm:pt-8 beside:grid-cols-2 beside:gap-x-10 beside:pt-0 lg:grid-cols-2">
          <section aria-label="The year ahead" className="beside:order-2 lg:order-2">
            <p className="text-sm text-muted-foreground">Already spoken for, a month</p>
            <Money
              value={isReading ? (KNOWN[0] * read) / SORTED_ALONE.length : monthly}
              whole
              className="display-number mt-1 block text-4xl font-semibold sm:text-7xl beside:text-5xl"
            />
            <YearAhead layers={isReading ? [KNOWN.map((amount) => (amount * read) / SORTED_ALONE.length)] : layers} unsure={isDone ? 0 : LOOSE_ENDS.length - learned.length} colors={colors} />
          </section>

          <section aria-label="What it’s asking" className="min-h-[24rem]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={isReading ? "reading" : (looseEnd?.id ?? "done")}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.28, ease: EASE_OUT }}
              >
                {isReading && (
                  <ul aria-live="polite" className="text-xl font-medium sm:text-2xl">
                    {SORTED_ALONE.slice(0, read).map((line) => (
                      <motion.li key={line} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className="border-b py-4">
                        {line}
                      </motion.li>
                    ))}
                  </ul>
                )}
                {looseEnd && (
                  <>
                    <p className="text-sm text-muted-foreground">{learned.length + 1} of {LOOSE_ENDS.length}</p>
                    <p className="mt-3 break-words font-mono text-sm sm:text-base">{looseEnd.seen}</p>
                    <p className="text-base text-muted-foreground">{looseEnd.amount}</p>
                    <h1 className="mt-4 text-balance text-[clamp(1.875rem,5vw,3rem)] font-semibold leading-[1.08] tracking-[-0.035em] beside:mt-2 beside:text-[1.75rem]" style={{ color }}>
                      {looseEnd.id === "credit" ? `Interest of about ${rate}% a year.` : looseEnd.guess}
                    </h1>
                    <p className="mt-3 text-pretty text-base text-muted-foreground">{looseEnd.why}</p>
                    <dl className="mt-4">
                      {looseEnd.clues.map(({ from, says }) => (
                        <div key={says} className="grid gap-x-4 border-t py-2.5 text-sm sm:grid-cols-[9rem_1fr]">
                          <dt className="text-muted-foreground">{from}</dt>
                          <dd className="text-pretty">{says}</dd>
                        </div>
                      ))}
                    </dl>
                    {looseEnd.id === "credit" && (
                      <div className="mt-3" style={{ "--slider-color": color } as React.CSSProperties}>
                        <p className="flex justify-between text-sm">
                          <span className="text-muted-foreground">Costs about</span>
                          <span className="font-semibold tabular-nums">{formatMoney(Math.round(interest * 100) / 100)} a month</span>
                        </p>
                        <Slider aria-label="Yearly interest" min={3} max={12} step={0.1} value={[rate]} onValueChange={([value]) => setRate(Math.round(value * 10) / 10)} />
                      </div>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {answers.map((answer, index) => (
                        <button
                          key={answer.say}
                          type="button"
                          onClick={() => {
                            setLearned([...learned, answer]);
                            window.scrollTo({ top: 0 });
                          }}
                          className={cn(
                            "min-h-12 rounded-full px-5 text-base font-medium outline-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring",
                            index === 0 && looseEnd.id !== "park" ? "bg-primary text-primary-foreground" : "bg-muted",
                          )}
                        >
                          {answer.say}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {isDone && (
                  <>
                    <h1 className="text-balance text-[clamp(2.25rem,6vw,4rem)] font-semibold leading-[1.02] tracking-[-0.04em]">Now it knows your year.</h1>
                    <ul className="mt-6">
                      {learned.map(({ learned: line }) => (
                        <li key={line} className="border-t py-3 text-base">{line}</li>
                      ))}
                    </ul>
                    <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
                      <Link href="/play/ask" className="flex min-h-12 items-center rounded-full bg-primary px-6 font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        Ask it something
                      </Link>
                      <button
                        type="button"
                        onClick={() => { setLearned([]); setRead(0); setRate(6.2); }}
                        className="min-h-11 rounded-md text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Play it again
                      </button>
                    </div>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </section>
        </div>
      )}
    </PlayFrame>
  );
}

/** Room above the tallest month, for what isn't known yet. */
const MOST = 2285 + 62 + 59 + 180 + 399 + 260;
/** Rent and bills would dwarf the rest, so the columns start partway up and say so. */
const FLOOR = 1800;

/** Twelve months that go from a haze to something solid as each question is answered. */
function YearAhead({ layers, unsure, colors }: { layers: Year[]; unsure: number; colors: string[] }) {
  const share = (amount: number) => `${(amount / (MOST - FLOOR)) * 100}%`;
  return (
    <div className="mt-2 sm:mt-6">
      <div className="flex h-24 items-end gap-1 sm:h-56 sm:gap-2 lg:h-72 beside:h-52" role="img" aria-label={`The next ${MONTHS_AHEAD} months. ${unsure} things still unknown.`}>
        {NONE.map((_, month) => (
          <div key={month} className="flex h-full flex-1 flex-col justify-end gap-0.5">
            <motion.div
              className="rounded-t-md"
              initial={false}
              animate={{ height: `${unsure * (5.5 + ((month * 7) % 4))}%`, opacity: unsure ? 0.75 : 0 }}
              transition={{ duration: 0.6, ease: EASE_OUT, delay: month * 0.02 }}
              style={{
                color: colors[LOOSE_ENDS.length - unsure] ?? colors[0],
                background: "conic-gradient(currentColor 25%, transparent 0 50%, currentColor 0 75%, transparent 0) 0 0 / 6px 6px",
                maskImage: "linear-gradient(to top, black, transparent)",
              }}
            />
            {[...layers].reverse().map((year, index) => {
              const layer = layers.length - 1 - index;
              const amount = layer === 0 ? Math.max(0, year[month] - FLOOR) : year[month];
              return (
                <motion.div
                  key={layer}
                  initial={{ height: 0 }}
                  animate={{ height: share(amount) }}
                  transition={{ duration: 0.6, ease: EASE_OUT, delay: month * 0.02 }}
                  className="rounded-sm"
                  style={{ background: layer === 0 ? "var(--foreground)" : colors[layer - 1], opacity: layer === 0 ? 0.85 : 1 }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>{monthName(addMonths(SAMPLE_TODAY.month, 1), "short")}</span>
        <span>Columns start at {formatWholeMoney(FLOOR)}</span>
        <span>{monthName(addMonths(SAMPLE_TODAY.month, MONTHS_AHEAD), "short")}</span>
      </div>
    </div>
  );
}
