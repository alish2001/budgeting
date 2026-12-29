"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import { useWindowHeight } from "@/components/play/use-window-height";
import { PlayFrame } from "@/components/play/frame";
import { Slider } from "@/components/ui/slider";
import { getMoneyScale } from "@/lib/chart-scale";
import { useDesignLanguage } from "@/lib/design-language-context";
import { SAMPLE_TODAY } from "@/lib/play/ledger";
import { DAYS, EATING_OUT, NORMAL, THIS_MONTH, getForecast, isNormal } from "@/lib/play/normal";
import { useElementWidth } from "@/lib/use-element-width";
import { useTweened } from "@/lib/use-tweened";
import { cn, formatCompactMoney, formatWholeMoney } from "@/lib/utils";

const { day: TODAY } = SAMPLE_TODAY;
const GOAL = { name: "Japan", price: 6000, monthly: 500 };
const CREEP = Math.round((EATING_OUT.now - EATING_OUT.before) / 5) * 5;

const monthsToGoal = (extra: number) => Math.ceil(GOAL.price / (GOAL.monthly + extra));

export function NormalSample() {
  const { designLanguage } = useDesignLanguage();
  const color = getTintColor(0.2, designLanguage);
  const [step, setStep] = useState(0);
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [less, setLess] = useState(0);
  const [pointed, setPointed] = useState<number | null>(null);
  const [done, setDone] = useState<string[]>([]);

  const forecast = useMemo(() => getForecast(less), [less]);
  const spent = THIS_MONTH[TODAY];
  const day = pointed ?? TODAY;
  const total = day <= TODAY ? THIS_MONTH[day] : forecast[day - TODAY];
  const next = (what: string) => {
    setDone([...done, what]);
    setIsAdjusting(false);
    setStep(step + 1);
  };

  return (
    <PlayFrame name="Normal" real="What’s normal comes from eleven months of invented purchases. The three notes are written in advance, with figures from those purchases.">
      <div className="pt-4 sm:pt-10 beside:pt-0">
        <p className="text-base text-muted-foreground sm:text-lg">Thursday, December {TODAY}</p>
        <h1 className="mt-2 text-balance text-[clamp(2.5rem,8vw,5rem)] font-semibold leading-none tracking-[-0.045em] beside:mt-0 beside:text-[2.75rem]">
          {isNormal(spent, TODAY) ? "A normal month, so far." : "A busier month than usual."}
        </h1>
        <p className="mt-4 max-w-2xl text-pretty text-lg text-muted-foreground sm:text-xl beside:mt-2 beside:max-w-none beside:text-base">
          {formatWholeMoney(spent)} on everyday things. By now it’s usually somewhere between {formatWholeMoney(NORMAL.low[TODAY])} and {formatWholeMoney(NORMAL.high[TODAY])}.
        </p>
      </div>

      <div className="mt-8 grid flex-1 content-start gap-x-14 gap-y-8 beside:mt-4 beside:grid-cols-[minmax(0,1fr)_19rem] beside:gap-x-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <p className="mb-1 flex min-h-6 justify-between text-sm">
            <span className="text-muted-foreground">
              {day === TODAY ? "Today" : `December ${Math.max(1, day)}`}
              {day > TODAY && ", if it goes on like this"}
            </span>
            <span className="font-semibold tabular-nums">{formatWholeMoney(total)}</span>
          </p>
          <Band color={color} forecast={forecast} pointed={pointed} onPoint={setPointed} />
        </div>

        {/* One thing at a time, and an end to it */}
        <section aria-label="Worth a look" className="lg:border-l lg:pl-10">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: EASE_OUT }}
            >
              {step === 0 && (
                <Note
                  title="Eating out has crept up"
                  body={`It was about ${formatWholeMoney(EATING_OUT.before)} a month until August, and it’s ${formatWholeMoney(EATING_OUT.now)} now. Fine if you’re enjoying it.`}
                  picture={<Creep color={color} />}
                >
                  {isAdjusting ? (
                    <div className="w-full" style={{ "--slider-color": color } as React.CSSProperties}>
                      <p className="flex justify-between text-sm">
                        <span className="text-muted-foreground">A little less each month</span>
                        <span className="font-semibold tabular-nums">{formatWholeMoney(less)}</span>
                      </p>
                      <Slider aria-label="A little less each month" min={0} max={CREEP} step={5} value={[less]} onValueChange={([value]) => setLess(value)} />
                      <p aria-live="polite" className="mb-4 mt-1 min-h-12 text-base">
                        {monthsToGoal(less) < monthsToGoal(0)
                          ? `${GOAL.name} comes ${monthsToGoal(0) - monthsToGoal(less) === 1 ? "a month" : `${monthsToGoal(0) - monthsToGoal(less)} months`} sooner.`
                          : `${GOAL.name} stays ${monthsToGoal(0)} months away.`}
                      </p>
                      <Choice isMain onClick={() => next(`Eating out: ${formatWholeMoney(EATING_OUT.now - less)} a month feels right`)}>Sounds good</Choice>
                    </div>
                  ) : (
                    <>
                      <Choice isMain onClick={() => next(`Eating out: ${formatWholeMoney(EATING_OUT.now)} is the new normal`)}>That’s my normal now</Choice>
                      <Choice onClick={() => { setIsAdjusting(true); setLess(Math.round(CREEP / 10) * 5); }}>Bring it back a little</Choice>
                    </>
                  )}
                </Note>
              )}
              {step === 1 && (
                <Note title="Two music services" body="Tuneful is $11.99 and Loop Music is $10.99, both every month. Loop Music renews on January 14.">
                  <Choice isMain onClick={() => next("Loop Music: a reminder on January 12")}>Remind me on January 12</Choice>
                  <Choice onClick={() => next("Music: keeping both")}>We use both</Choice>
                </Note>
              )}
              {step === 2 && (
                <Note title="The rest of the month looks quiet" body="No big bills until rent on January 1, and that’s covered. About $1,226 will be left over, as usual.">
                  <Choice isMain onClick={() => next("December: all covered")}>Nice</Choice>
                </Note>
              )}
              {step === 3 && (
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">That’s everything.</h2>
                  <p className="mt-2 text-base text-muted-foreground">Nothing needs you until Sunday.</p>
                  <ul className="mt-6">
                    {done.map((line) => (
                      <li key={line} className="border-t py-3 text-sm">{line}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => { setStep(0); setDone([]); setLess(0); }}
                    className="min-h-11 rounded-md text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Play it again
                  </button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </section>
      </div>
    </PlayFrame>
  );
}

function Note({ title, body, picture, children }: { title: string; body: string; picture?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="text-balance text-2xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-2 text-pretty text-base text-muted-foreground">{body}</p>
      {picture}
      <div className="mt-6 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Choice({ isMain = false, onClick, children }: { isMain?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "min-h-12 rounded-full px-5 text-base font-medium outline-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring",
        isMain ? "bg-primary text-primary-foreground" : "bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function Creep({ color }: { color: string }) {
  const most = Math.max(...EATING_OUT.byMonth.map(({ amount }) => amount));
  return (
    <div aria-hidden="true" className="mt-5 flex h-16 items-end gap-1">
      {EATING_OUT.byMonth.map(({ month, amount }, index) => (
        <span
          key={month}
          className="flex-1 rounded-sm"
          style={{ height: `${(amount / most) * 100}%`, background: index > 7 ? color : "var(--track)" }}
        />
      ))}
    </div>
  );
}

const TOP = 12;
const BOTTOM = 26;
const LEFT = 48;
const RIGHT = 10;

/** This month as a line, over the space where months usually go. */
function Band({ color, forecast, pointed, onPoint }: { color: string; forecast: number[]; pointed: number | null; onPoint: (day: number | null) => void }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const windowHeight = useWindowHeight();
  const height = Math.round(Math.min(420, Math.max(220, Math.min(width * 0.5, windowHeight - 260))));
  const { high, ticks } = getMoneyScale([0, ...NORMAL.high, ...forecast], 4);
  const target = useMemo(() => Object.fromEntries(forecast.map((value, index) => [index, value])), [forecast]);
  const eased = useTweened(target, 0.5);
  const inner = Math.max(1, width - LEFT - RIGHT);
  const toX = (day: number) => LEFT + (day / DAYS) * inner;
  const toY = (value: number) => TOP + (1 - value / high) * (height - TOP - BOTTOM);
  const line = (values: number[], from = 0) => values.map((value, index) => `${toX(from + index).toFixed(1)},${toY(value).toFixed(1)}`);
  const ahead = forecast.map((_, index) => eased[index]);
  const day = pointed ?? TODAY;
  const value = day <= TODAY ? THIS_MONTH[day] : ahead[day - TODAY];

  const point = (event: React.PointerEvent) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    onPoint(Math.min(DAYS, Math.max(0, Math.round(((event.clientX - bounds.left - LEFT) / inner) * DAYS))));
  };

  return (
    <div ref={ref}>
      <svg
        width="100%"
        height={height}
        role="img"
        aria-label={`Everyday spending in December: ${formatWholeMoney(THIS_MONTH[TODAY])} by today, inside the usual range.`}
        className="touch-pan-y select-none"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => onPoint(null)}
      >
        {width > 0 && (
          <>
            {ticks.map((tick) => (
              <text key={tick} x={LEFT - 10} y={toY(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatCompactMoney(tick)}
              </text>
            ))}
            <path d={`M${line(NORMAL.high).join("L")}L${line(NORMAL.low).reverse().join("L")}Z`} fill={color} opacity={0.16} />
            <path d={`M${line(NORMAL.middle).join("L")}`} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="1 6" strokeLinecap="round" opacity={0.8} />
            <text x={width - RIGHT} y={height - BOTTOM - 12} textAnchor="end" className="fill-muted-foreground text-[13px]">
              Where it usually goes
            </text>
            <line x1={toX(day)} x2={toX(day)} y1={TOP} y2={height - BOTTOM} stroke="var(--foreground)" opacity={0.18} />
            <path d={`M${line(ahead, TODAY).join("L")}`} fill="none" stroke="var(--foreground)" strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" opacity={0.6} />
            <motion.path
              d={`M${line(THIS_MONTH).join("L")}`}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth={3.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 1.1, ease: EASE_OUT }}
            />
            <circle cx={toX(day)} cy={toY(value)} r={7} fill="var(--foreground)" stroke="var(--background)" strokeWidth={3} />
            {[1, 8, 15, 22, DAYS].map((mark, index) => (
              <text key={mark} x={toX(mark)} y={height - 6} textAnchor={index === 4 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
                {index === 0 ? "Dec 1" : mark}
              </text>
            ))}
          </>
        )}
      </svg>
    </div>
  );
}
