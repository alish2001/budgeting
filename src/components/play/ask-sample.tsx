"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { DissolveText } from "@/components/dashboard/dissolve-text";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { AskBar } from "@/components/play/ask-bar";
import { PlayFrame } from "@/components/play/frame";
import { MoneyPaths } from "@/components/play/money-paths";
import { Slider } from "@/components/ui/slider";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getTint } from "@/lib/lab-colors";
import { parseAmount } from "@/lib/money-input";
import {
  getPaths,
  getSpending,
  getWorking,
  pickWay,
  readQuestion,
  type Buy,
  type Change,
  type Question,
  type Spend,
} from "@/lib/play/ask";
import { PERSON } from "@/lib/play/ledger";
import { cn, formatWholeMoney } from "@/lib/utils";

const FIRST_IDEAS = [
  "Can I buy a $4,500 Eight Sleep?",
  "What if I finance a $35,000 car over 5 years?",
  "How much do I really spend on food?",
  "What if I took a $600 pay cut?",
];

const NOT_UNDERSTOOD =
  "This sample only knows prices, loans, pay and what you spend on something. Try one with a price in it.";

interface Turn {
  said: string;
  question: Question;
}

function getIdeas(question: Question): string[] {
  if (question.kind === "spend") return ["How much do I spend on coffee?", "How much do I spend on eating out?", "Can I buy a $1,200 bike?"];
  if (question.kind === "change") return ["What if it’s $300?", "What if I got a $500 raise?", "Can I buy a $4,500 Eight Sleep?"];
  if (question.way === "finance") return ["What if I wait?", "Interest free", `Put ${formatWholeMoney(Math.round(question.price / 500) * 100)} down`, "Over 24 months"];
  return question.way === "save" ? ["Pay in full today", "What if I finance it?", "Over 24 months at 0%"] : ["What if I wait?", "What if I finance it?", "Over 24 months at 0%"];
}

export function AskSample() {
  const { designLanguage } = useDesignLanguage();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = turns.at(-1);

  // Named things keep one colour through every follow-up, as they do in Lab
  const subject = turn ? (turn.question.kind === "spend" ? turn.question.word || "everything" : turn.question.label) : "";
  const color = getTintColor(subject ? getTint(0.4, { name: subject }) : 0.4, designLanguage);

  const ask = (said: string) => {
    const question = readQuestion(said, turn?.question);
    setProblem(question ? null : NOT_UNDERSTOOD);
    if (!question) return;
    setTurns([...turns, { said, question }]);
    window.scrollTo({ top: 0 });
  };
  /** Dragging a control changes the answer in place. It isn't a new question. */
  const adjust = (question: Question) => turn && setTurns([...turns.slice(0, -1), { ...turn, question }]);

  return (
    <PlayFrame
      name="Ask"
      real="Your words are read by simple rules here, standing in for the AI. Every figure is worked out by the app with Lab’s own maths."
      className={turn ? undefined : "justify-center"}
    >
      {!turn ? (
        <div className="mx-auto w-full max-w-3xl py-8 beside:py-2">
          <h1 className="text-balance text-[clamp(2.75rem,9vw,5.5rem)] font-semibold leading-[0.98] tracking-[-0.045em]">
            Can I buy this?
          </h1>
          <p className="mb-8 mt-5 max-w-xl text-lg text-muted-foreground sm:text-xl">
            Ask in your own words. The answer is something you can move around, not a paragraph.
          </p>
          <AskBar
            label="Ask about your money"
            placeholder="A $900 couch, a pay cut…"
            ideas={FIRST_IDEAS}
            problem={problem}
            onAsk={ask}
            color={color}
            size="large"
          />
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 pt-2 sm:pt-6 beside:pt-0">
            <button
              type="button"
              onClick={() => {
                setTurns(turns.slice(0, -1));
                setProblem(null);
              }}
              aria-label={turns.length > 1 ? "Back to the last answer" : "Start again"}
              className="-ml-3 flex size-11 shrink-0 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-5" />
            </button>
            <p className="min-w-0 text-base text-muted-foreground sm:text-lg">{turn.said}</p>
          </div>
          <div className="flex-1 pb-8 pt-4 beside:pb-2 beside:pt-0">
            {turn.question.kind === "buy" ? (
              turn.question.price > 0 ? (
                <BuyAnswer question={turn.question} color={color} onChange={adjust} />
              ) : (
                <AskPrice key={turn.question.label} question={turn.question} color={color} onChange={adjust} />
              )
            ) : turn.question.kind === "change" ? (
              <ChangeAnswer question={turn.question} color={color} onChange={adjust} />
            ) : (
              <SpendView question={turn.question} color={color} />
            )}
          </div>
          <div className="sticky bottom-0 z-10 -mx-5 bg-gradient-to-t from-background from-80% to-transparent px-5 pb-2 pt-6 sm:-mx-8 sm:px-8">
            <AskBar
              label="Ask a follow-up"
              placeholder="What if…"
              ideas={getIdeas(turn.question)}
              problem={problem}
              onAsk={ask}
              color={color}
            />
          </div>
        </>
      )}
    </PlayFrame>
  );
}

function Headline({ children, color, detail }: { children: string; color: string; detail: string }) {
  return (
    <>
      <h1 className="text-[clamp(2.25rem,7vw,4.5rem)] font-semibold leading-[1.05] tracking-[-0.04em] beside:text-[2.5rem]">
        {/* The dissolving copy is one line, so long answers on a phone wrap in the plain one */}
        <span className="sr-only">{children}</span>
        <span aria-hidden="true" className="hidden h-[1.15em] sm:block">
          <DissolveText text={children} color={color} />
        </span>
        <span aria-hidden="true" className="text-balance sm:hidden" style={{ color }}>
          {children}
        </span>
      </h1>
      <p aria-live="polite" className="mt-3 max-w-2xl text-pretty text-lg text-muted-foreground sm:min-h-14 sm:text-xl beside:mt-1 beside:min-h-0 beside:max-w-none beside:text-base">
        {detail}
      </p>
    </>
  );
}

function BuyAnswer({ question, color, onChange }: { question: Buy; color: string; onChange: (question: Buy) => void }) {
  const [showsWorking, setShowsWorking] = useState(false);
  const paths = useMemo(() => getPaths(question), [question]);
  const chosen = paths.find(({ way }) => way === question.way)!;
  const sliderStyle = { "--slider-color": color } as React.CSSProperties;

  return (
    <div>
      <Headline color={color} detail={chosen.detail}>
        {chosen.answer}
      </Headline>

      <div className="mt-6 grid gap-x-12 gap-y-6 beside:mt-3 beside:grid-cols-[minmax(0,1fr)_15rem] beside:gap-x-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <MoneyPaths paths={paths} chosen={question.way} color={color} onChoose={(way) => onChange({ ...question, way })} />

        <div>
          <div role="radiogroup" aria-label="How to pay" className="grid grid-cols-3 gap-2 beside:grid-cols-1 beside:gap-0 lg:grid-cols-1 lg:gap-0">
            {paths.map(({ way, title, figure }) => {
              const isChosen = way === question.way;
              return (
                <button
                  key={way}
                  type="button"
                  role="radio"
                  aria-checked={isChosen}
                  onClick={() => onChange({ ...question, way })}
                  className={cn(
                    "min-h-16 border-t-2 py-2 text-left beside:flex beside:min-h-11 beside:items-center beside:justify-between outline-none transition-[opacity,border-color] duration-300 focus-visible:ring-2 focus-visible:ring-ring lg:py-3",
                    isChosen ? "border-[var(--lit)]" : "border-border opacity-55 hover:opacity-100",
                  )}
                  style={{ "--lit": color } as React.CSSProperties}
                >
                  <span className="block text-sm">{title}</span>
                  <span className="display-number mt-1 block whitespace-nowrap text-xl font-semibold sm:text-2xl lg:text-3xl beside:mt-0 beside:text-xl">{figure}</span>
                </button>
              );
            })}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={question.way}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="mt-4 lg:min-h-20"
              style={sliderStyle}
            >
              {question.way === "save" && (
                <label className="block text-sm text-muted-foreground">
                  <span className="flex justify-between">
                    Put toward it each month
                    <span className="font-medium text-foreground tabular-nums">{formatWholeMoney((PERSON.left * question.share) / 100)}</span>
                  </span>
                  <Slider
                    aria-label="Put toward it each month"
                    min={10}
                    max={100}
                    step={5}
                    value={[question.share]}
                    onValueChange={([share]) => onChange({ ...question, share })}
                  />
                </label>
              )}
              {question.way === "finance" && (
                <label className="block text-sm text-muted-foreground">
                  <span className="flex justify-between">
                    At {question.annualRate}%, over
                    <span className="font-medium text-foreground tabular-nums">{question.months} months</span>
                  </span>
                  <Slider
                    aria-label="Months to pay it back"
                    min={3}
                    max={Math.max(96, question.months)}
                    step={3}
                    value={[question.months]}
                    onValueChange={([months]) => onChange({ ...question, months })}
                  />
                </label>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <div className="mt-4">
        <button
          type="button"
          aria-expanded={showsWorking}
          onClick={() => setShowsWorking(!showsWorking)}
          className="flex min-h-11 items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          How this was worked out
          <ChevronDown className={cn("size-4 transition-transform", showsWorking && "rotate-180")} />
        </button>
        {showsWorking && (
          <div className="max-w-lg pb-2 text-sm">
            <p className="pb-2 text-muted-foreground">
              The AI’s only job is turning “{question.label}” and what you said into these fields. The app does the sums.
            </p>
            <dl>
              {getWorking(question).map(([name, value]) => (
                <div key={name} className="flex justify-between gap-4 border-t py-2">
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}

/** When a price is missing, that is the only thing asked. */
function AskPrice({ question, color, onChange }: { question: Buy; color: string; onChange: (question: Buy) => void }) {
  const [text, setText] = useState("");
  const amount = parseAmount(text);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (amount && amount > 0) onChange({ ...question, price: amount, way: question.way === "now" ? pickWay(amount) : question.way });
      }}
      className="py-6"
    >
      <label htmlFor="ask-price" className="block text-balance text-[clamp(2.25rem,7vw,4.5rem)] font-semibold leading-[1.05] tracking-[-0.04em]">
        {question.label}: about how much?
      </label>
      <div className="mt-8 flex items-center gap-4">
        <input
          id="ask-price"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          placeholder="$0"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="display-number w-full max-w-sm border-b-2 bg-transparent pb-2 text-5xl font-semibold outline-none placeholder:text-muted-foreground/50"
          style={{ borderColor: color, color }}
        />
        <button
          type="submit"
          disabled={!amount}
          className="min-h-12 shrink-0 rounded-full bg-primary px-6 font-medium text-primary-foreground outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-25"
        >
          See
        </button>
      </div>
    </form>
  );
}

function ChangeAnswer({ question, color, onChange }: { question: Change; color: string; onChange: (question: Change) => void }) {
  const { income, left, spending, saving } = PERSON;
  const then = left + question.amount;
  const isGain = question.amount > 0;
  const size = Math.abs(question.amount);
  const total = Math.max(income, income + question.amount, spending + saving);
  const parts = [
    { name: "Spending", amount: spending, fill: "var(--foreground)", opacity: 0.8 },
    { name: "Saving", amount: saving, fill: "var(--foreground)", opacity: 0.4 },
    { name: "Left over", amount: Math.max(0, Math.min(left, then)), fill: "var(--track)", opacity: 1 },
    { name: question.label, amount: size, fill: color, opacity: 1 },
  ];
  return (
    <div>
      <Headline
        color={color}
        detail={
          then >= 0
            ? `${formatWholeMoney(size)} ${isGain ? "more" : "less"} than now. ${isGain ? `Over a year that’s ${formatWholeMoney(size * 12)}.` : "Everything you usually spend and save still fits."}`
            : `Your usual month needs ${formatWholeMoney(-then)} more than that. Your savings would cover it for about ${Math.floor(PERSON.cash / -then)} months while you work it out.`
        }
      >
        {then >= 0 ? `${formatWholeMoney(then)} left each month.` : `${formatWholeMoney(-then)} short each month.`}
      </Headline>
      <div className="mt-8 flex h-20 gap-1 sm:h-28 beside:mt-4 beside:h-16" aria-hidden="true">
        {parts.map(({ name, amount, fill, opacity }) => (
          <div
            key={name}
            className={cn("rounded-xl transition-[flex-grow] duration-500 ease-out", name === question.label && !isGain && "hatched")}
            style={{ flexGrow: amount / total, flexBasis: 0, background: name === question.label && !isGain ? undefined : fill, opacity, outline: name === question.label && !isGain ? `2px dashed ${color}` : undefined, outlineOffset: -2 }}
          />
        ))}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {parts.map(({ name, amount }) => (
          <div key={name} className="flex gap-2">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="font-semibold tabular-nums"><Money value={amount} whole /></dd>
          </div>
        ))}
      </dl>
      <label className="mt-8 block max-w-lg text-sm beside:mt-3 text-muted-foreground" style={{ "--slider-color": color } as React.CSSProperties}>
        <span className="flex justify-between">
          {question.label}, a month
          <span className="font-medium text-foreground tabular-nums">{formatWholeMoney(size)}</span>
        </span>
        <Slider
          aria-label={`${question.label}, a month`}
          min={0}
          max={Math.max(3000, size)}
          step={25}
          value={[size]}
          onValueChange={([next]) => onChange({ ...question, amount: isGain ? Math.max(1, next) : -Math.max(1, next) })}
        />
      </label>
    </div>
  );
}

function SpendView({ question, color }: { question: Spend; color: string }) {
  const { title, months, average, low, high, parts } = useMemo(() => getSpending(question), [question]);
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = pointed === null ? null : months[pointed];
  const name = (month: string, style: "long" | "short" | "narrow") =>
    new Intl.DateTimeFormat("en-US", { month: style }).format(new Date(2026, Number(month.slice(5)) - 1, 1));
  return (
    <div>
      <Headline
        color={color}
        detail={`${title}, in a usual month. The quietest was ${formatWholeMoney(low)} and the busiest ${formatWholeMoney(high)}.`}
      >
        {`About ${formatWholeMoney(Math.round(average / 10) * 10)}.`}
      </Headline>
      <div className="mt-8 grid gap-x-12 gap-y-8 beside:mt-3 beside:grid-cols-[minmax(0,1fr)_15rem] lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div>
          <p className="mb-2 min-h-5 text-sm">
            {shown ? (
              <>
                <span className="text-muted-foreground">{name(shown.month, "long")} </span>
                <span className="font-semibold tabular-nums">{formatWholeMoney(shown.amount)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">January to November</span>
            )}
          </p>
          <div className="relative flex h-48 items-end gap-1 sm:h-64 sm:gap-2 beside:h-40" onPointerLeave={() => setPointed(null)}>
            {months.map(({ month, amount }, index) => (
              <button
                key={month}
                type="button"
                aria-label={`${name(month, "long")}: ${formatWholeMoney(amount)}`}
                onPointerEnter={() => setPointed(index)}
                onFocus={() => setPointed(index)}
                onBlur={() => setPointed(null)}
                onClick={() => setPointed(index)}
                className="flex h-full flex-1 cursor-default flex-col justify-end rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <motion.span
                  className="block w-full rounded-md"
                  style={{ background: color }}
                  initial={{ height: 0 }}
                  animate={{ height: `${high > 0 ? (amount / high) * 88 : 0}%`, opacity: pointed === null || pointed === index ? 1 : 0.35 }}
                  transition={{ duration: 0.5, ease: EASE_OUT, delay: pointed === null ? index * 0.02 : 0 }}
                />
                <span className="pt-1.5 text-center text-xs text-muted-foreground">{name(month, "narrow")}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <ul>
            {parts.map((part) => (
              <li key={part.name} className="flex justify-between gap-4 border-t py-2.5 text-sm">
                <span>{part.name}</span>
                <span className="font-semibold tabular-nums">{formatWholeMoney(part.amount)}</span>
              </li>
            ))}
          </ul>
          <Link href="/play/sort" className="mt-2 inline-flex min-h-11 items-center rounded-md text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            See every purchase in Sort
          </Link>
        </div>
      </div>
    </div>
  );
}
