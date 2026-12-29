"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getSubtreeItemTotal, getTopLevelCategories, isSavingsCategory } from "@/lib/budget-plan";
import { getDebts, monthsToDebtFree } from "@/lib/debt";
import { summarizePlan } from "@/lib/plan-summary";
import { getMonthlySpending, monthsToReach, projectNetWorth } from "@/lib/projection";
import { cn, formatMonth, formatPercent, formatWholeMoney } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

const HORIZON = 360;
const EDITIONS = [0, 10, 20, 30];
const THIS_YEAR = new Date().getFullYear();
const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

const spell = (count: number) => NUMBERS[count] ?? String(count);
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** "More than a quarter", for a share of the whole. */
function describeShare(share: number): string {
  const marks: [number, string][] = [[2 / 3, "two thirds"], [1 / 2, "half"], [1 / 3, "a third"], [1 / 4, "a quarter"], [1 / 5, "a fifth"], [1 / 10, "a tenth"]];
  const mark = marks.find(([size]) => share >= size - 0.012);
  if (!mark) return "A little";
  return share - mark[0] > 0.02 ? `More than ${mark[1]}` : mark[1].replace(/^./, (letter) => letter.toUpperCase());
}

interface Story {
  headline: string;
  deck: string;
  body: string[];
}

function useNews(plan: BudgetPlan) {
  return useMemo(() => {
    const { netWorth, money } = getNetWorthOutlook(plan, 720);
    const values = projectNetWorth({ ...netWorth, months: HORIZON });
    const month = summarizePlan(plan, "month");
    const spending = getMonthlySpending(plan);
    return {
      values,
      month,
      optionalAt: spending > 0 ? monthsToReach(spending * 300, money) : null,
      debtFreeAt: getDebts(plan).length > 0 ? monthsToDebtFree(plan) : null,
      items: plan.budgetItems
        .filter((item) => item.amount > 0 && !isSavingsCategory(plan, item.categoryId))
        .sort((a, b) => b.amount - a.amount),
    };
  }, [plan]);
}

function writeStory(edition: number, { values, month, optionalAt, debtFreeAt, items }: ReturnType<typeof useNews>): Story {
  const { income, spending, saving, leftover } = month;
  if (edition === 0) {
    const share = income > 0 ? leftover / income : 0;
    const biggest = items[0];
    return {
      headline: leftover > 0 ? `${describeShare(share)} of it is still yours to decide` : "Every dollar has somewhere to be",
      deck: `${formatWholeMoney(income)} comes in each month. ${formatWholeMoney(spending)} runs a life, ${formatWholeMoney(saving)} is put by${leftover > 0 ? `, and ${formatWholeMoney(leftover)} waits for a good idea` : ""}.`,
      body: [
        biggest
          ? `The largest line this month is ${biggest.label.toLowerCase()}, at ${formatWholeMoney(biggest.amount)}, or ${formatPercent((biggest.amount / income) * 100)} of what comes in. After it come ${list(items.slice(1, 4).map((item) => `${item.label.toLowerCase()} (${formatWholeMoney(item.amount)})`))}.`
          : "Nothing has been spent, and nobody is asking why.",
        saving > 0 ? `Another ${formatWholeMoney(saving)} goes to later, which over a year makes ${formatWholeMoney(saving * 12)} before it earns a cent.` : "",
        leftover > 0 ? `That leaves ${formatWholeMoney(leftover)} without a job. Kept, it would be ${formatWholeMoney(leftover * 12)} by this time next year. Spent, it would be a very good year.` : "",
      ].filter(Boolean),
    };
  }
  const at = edition * 12;
  const isFree = optionalAt !== null && optionalAt <= at;
  const debtYears = debtFreeAt !== null && debtFreeAt <= at ? Math.floor((at - debtFreeAt) / 12) : null;
  return {
    headline: isFree ? "Work, it turns out, is optional" : `Quiet habit reaches ${formatWholeMoney(values[at])}`,
    deck: `Net worth stands at ${formatWholeMoney(values[at])} in the money of ${THIS_YEAR}, ${formatWholeMoney(values[at] - values[0])} more than ${edition} years ago.`,
    body: [
      `No single month did it. ${formatWholeMoney(saving + Math.max(0, leftover))} was kept each month, prices went up, and so did the amount.`,
      isFree
        ? `Since ${formatMonth(optionalAt!)}, savings have been 25 times a year’s spending, the usual rule of thumb for living off them. What happens on Monday is now a matter of taste.`
        : optionalAt !== null
          ? `At this pace, work becomes optional in ${formatMonth(optionalAt)}, when savings reach 25 times a year’s spending.`
          : "The figures were unremarkable from one month to the next, and remarkable from one decade to the next.",
      debtYears === null ? "" : debtYears === 0 ? "The last debt was paid off this year." : `The last debt was paid off ${spell(debtYears).toLowerCase()} year${debtYears === 1 ? "" : "s"} ago and is no longer mentioned at dinner.`,
    ].filter(Boolean),
  };
}

const WANTED = [
  { title: "Camper van", price: 45_000, line: "Must like mountains and slow roads." },
  { title: "Grand piano", price: 28_000, line: "Upstairs neighbours need not apply." },
  { title: "A month in Lisbon", price: 6_500, line: "Tiles, custard tarts, no return date." },
];

/** The plan as a newspaper with a readership of one. Later editions report from later years. */
export function PaperLook() {
  const { state } = useBudget();
  const reduceMotion = useReducedMotion();
  const [edition, setEdition] = useState(0);
  const news = useNews(state);
  const story = writeStory(edition, news);
  const { values, month, debtFreeAt, optionalAt } = news;
  const at = edition * 12;
  const categories = getTopLevelCategories(state)
    .map((category) => ({ id: category.id, name: category.name, amount: getSubtreeItemTotal(state, category.id) }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  return (
    <main className="min-h-dvh bg-[#f3efe4] font-serif text-[#1b1916] selection:bg-[#1b1916] selection:text-[#f3efe4] print:bg-white">
      <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-8">
        <nav aria-label="Edition" className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 font-sans text-sm print:hidden">
          <Link href="/" className="flex h-11 items-center rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current">Back to the app</Link>
          <div role="radiogroup" aria-label="Edition" className="flex">
            {EDITIONS.map((years) => (
              <button
                key={years}
                type="button"
                role="radio"
                aria-checked={edition === years}
                onClick={() => setEdition(years)}
                className={cn(
                  "h-11 rounded-md px-3 tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current",
                  edition === years ? "font-semibold underline decoration-2" : "opacity-60",
                )}
              >
                {years === 0 ? "This month" : THIS_YEAR + years}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => window.print()} className="h-11 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current max-sm:hidden">
            Print
          </button>
        </nav>

        <header className="border-y-[3px] border-double border-current pb-4 pt-3 text-center sm:pb-8 sm:pt-5">
          <p className="text-[clamp(3rem,14vw,9.5rem)] font-bold leading-[0.95] tracking-[-0.045em]">Oversight</p>
        </header>
        <p className="flex justify-between gap-4 border-b border-current py-1.5 text-xs sm:text-sm">
          <span>{formatMonth(at)}</span>
          <span className="max-sm:hidden">Circulation: one</span>
          <span>{state.name ?? "Your plan"}</span>
        </p>

        <AnimatePresence mode="wait" initial={false}>
          <motion.article
            key={edition}
            initial={{ opacity: 0, y: reduceMotion ? 0 : 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="pt-6 sm:pt-10"
          >
            <h1 className="max-w-[17em] text-balance text-[clamp(2.1rem,7.4vw,5.25rem)] font-bold leading-[1.04] tracking-[-0.03em]">{story.headline}</h1>
            <p className="mt-4 max-w-3xl text-pretty text-lg italic leading-relaxed sm:mt-6 sm:text-2xl">{story.deck}</p>

            <figure className="mt-8 sm:mt-10">
              <Engraving values={values} at={at} />
              <figcaption className="mt-2 text-xs sm:text-sm">
                The next thirty years, seen from here. Drawn to scale: the far summit is {formatWholeMoney(values[HORIZON])}
                {at > 0 ? `, and the flag is where we stand today at ${formatWholeMoney(values[at])}.` : "."}
              </figcaption>
            </figure>

            <div className="mt-8 grid gap-8 border-t border-current pt-6 md:grid-cols-[1.5fr_1fr] lg:grid-cols-[1.7fr_1fr_1fr] lg:gap-10">
              <div className="space-y-4 text-pretty text-[1.05rem] leading-[1.75]">
                {story.body.map((paragraph, index) => (
                  <p key={paragraph} className={cn(index === 0 && "first-letter:float-left first-letter:mr-2 first-letter:mt-1.5 first-letter:text-[4.1rem] first-letter:font-bold first-letter:leading-[0.78]")}>
                    {paragraph}
                  </p>
                ))}
              </div>

              <section className="md:border-l md:border-current md:pl-6 lg:pl-8">
                <h2 className="text-xl font-bold">The month in lines</h2>
                <table className="mt-3 w-full text-[0.95rem] tabular-nums">
                  <tbody>
                    <Row label="Coming in" value={month.income} isStrong />
                    {categories.map((category) => (
                      <Row key={category.id} label={category.name} value={category.amount} />
                    ))}
                    <Row label={month.leftover < 0 ? "More than comes in" : "Yours to decide"} value={Math.abs(month.leftover)} isStrong />
                  </tbody>
                </table>
                <h2 className="mt-8 text-xl font-bold">Outlook</h2>
                <p className="mt-2 leading-relaxed">
                  {debtFreeAt === null ? "Clear, with no debts in sight." : debtFreeAt <= at ? "Debts have cleared." : `Debts clearing by ${formatMonth(debtFreeAt)}.`}{" "}
                  {optionalAt !== null && optionalAt > at && `Long sunny spells from ${formatMonth(optionalAt)}, when work becomes optional.`}
                  {optionalAt !== null && optionalAt <= at && "Sunny, with no change expected."}
                </p>
              </section>

              <section className="border-t border-current pt-6 md:col-span-2 lg:col-span-1 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
                <h2 className="text-xl font-bold">Wanted</h2>
                <ul className="mt-3 grid gap-x-8 md:grid-cols-3 lg:grid-cols-1">
                  {WANTED.map((notice) => (
                    <li key={notice.title} className="border-t border-current/40 py-3 first:border-t-0 first:pt-0 md:border-t-0 md:pt-0 lg:border-t lg:pt-3 lg:first:border-t-0 lg:first:pt-0">
                      <p className="font-bold">{notice.title}, about {formatWholeMoney(notice.price)}</p>
                      <p className="mt-0.5 leading-snug">
                        {notice.line}{" "}
                        {month.leftover > 0 && `Paid outright from what’s left over in ${describeWait(notice.price / month.leftover)}.`}
                      </p>
                    </li>
                  ))}
                </ul>
                <Link href="/?view=lab" className="mt-1 inline-flex h-11 items-center rounded-md font-bold underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-current print:hidden">
                  Place your own in the Lab
                </Link>
              </section>
            </div>
          </motion.article>
        </AnimatePresence>
      </div>
    </main>
  );
}

function describeWait(months: number): string {
  const whole = Math.max(1, Math.ceil(months));
  return `${spell(whole).toLowerCase()} month${whole === 1 ? "" : "s"}`;
}

function Row({ label, value, isStrong = false }: { label: string; value: number; isStrong?: boolean }) {
  return (
    <tr className={cn("border-b border-current/30", isStrong && "font-bold")}>
      <th scope="row" className={cn("py-1.5 text-left", isStrong ? "font-bold" : "font-normal")}>{label}</th>
      <td className="py-1.5 text-right">{formatWholeMoney(value)}</td>
    </tr>
  );
}

const WIDE = 1100;
const TALL = 380;
const GROUND = TALL - 6;

/** Net worth as hills cut in wood: shade is only ever thicker or thinner lines. */
function Engraving({ values, at }: { values: number[]; at: number }) {
  const { shade, ridge, sky, flag } = useMemo(() => {
    const top = Math.max(...values, 1);
    const yAt = (x: number) => {
      const month = (x / WIDE) * HORIZON;
      const low = Math.min(HORIZON - 1, Math.floor(month));
      const value = values[low] + (values[low + 1] - values[low]) * (month - low);
      // The land rolls a little, but by less than the lines are apart
      return GROUND - (Math.max(0, value) / top) * (TALL * 0.8) + Math.sin(x / 34) * 2.2;
    };
    const step = 10;
    const points = Array.from({ length: WIDE / step + 1 }, (_, index) => index * step);
    const ridge = `M${points.map((x) => `${x} ${yAt(x).toFixed(1)}`).join("L")}`;

    // Lines that follow the ridge down, thick in the folds and thin where light lands
    let shade = "";
    for (let line = 1; line < 62; line += 1) {
      const upper: string[] = [];
      const lower: string[] = [];
      const flush = () => {
        if (upper.length > 1) shade += `M${upper.join("L")}L${lower.reverse().join("L")}Z`;
        upper.length = 0;
        lower.length = 0;
      };
      for (const x of points) {
        const y = yAt(x) + line * 6.2 + Math.sin(x / 90 + line * 0.35) * line * 0.22;
        if (y > GROUND) {
          flush();
          continue;
        }
        const fold = 0.5 + 0.5 * Math.sin(x / 58 + line * 0.24 + Math.sin(x / 131) * 2);
        const thick = 0.35 + fold ** 2 * 3.1 + Math.min(1, line / 40) * 0.8;
        upper.push(`${x} ${(y - thick / 2).toFixed(1)}`);
        lower.push(`${x} ${(y + thick / 2).toFixed(1)}`);
      }
      flush();
    }

    // Sky, stopping short of the hills and of the sun
    let sky = "";
    const sun = { x: WIDE * 0.36, y: 118, clear: 86 };
    for (let y = 8; y < TALL * 0.76; y += 9) {
      let from: number | null = null;
      for (let x = 0; x <= WIDE; x += 5) {
        const isClear = Math.hypot(x - sun.x, y - sun.y) < sun.clear || y > yAt(x) - 9 || Math.sin(x / 71 + y * 1.7) + Math.sin(x / 23 + y) * 0.35 > 0.72;
        if (!isClear && from === null) from = x;
        if ((isClear || x === WIDE) && from !== null) {
          if (x - from > 14) sky += `M${from} ${y}H${x - 4}`;
          from = null;
        }
      }
    }
    const flagX = Math.min(WIDE - 26, (at / HORIZON) * WIDE);
    return { shade, ridge, sky, flag: { x: flagX, y: yAt(flagX) } };
  }, [values, at]);

  return (
    <svg viewBox={`0 0 ${WIDE} ${TALL}`} role="img" aria-label="Hills rising from left to right, drawn from net worth over thirty years" className="block w-full max-sm:h-56" preserveAspectRatio="xMidYMax slice">
      <path d={sky} stroke="currentColor" strokeWidth={0.9} opacity={0.75} />
      {/* The logo, up early */}
      <g transform={`translate(${WIDE * 0.36} 118) scale(62)`} fill="none" stroke="currentColor">
        <circle r={0.805} strokeWidth={0.39} pathLength={12} strokeDasharray="11 1" transform="rotate(-90)" />
        <circle r={0.44} strokeWidth={0.1} pathLength={1} strokeDasharray="0.96 0.04" transform="rotate(-83)" />
      </g>
      <path d={shade} fill="currentColor" />
      <path d={ridge} fill="none" stroke="currentColor" strokeWidth={2.4} />
      {at > 0 && (
        <g stroke="currentColor" strokeWidth={2.4}>
          <path d={`M${flag.x} ${flag.y}V${Math.max(4, flag.y - 54)}`} />
          <path d={`M${flag.x} ${Math.max(4, flag.y - 54)}l26 9l-26 9z`} fill="currentColor" />
        </g>
      )}
    </svg>
  );
}
