"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import type { Answer } from "@/lib/assistant/look";
import { getMoneyScale } from "@/lib/chart-scale";
import { getCategoryPalette } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { useElementWidth } from "@/lib/use-element-width";
import type { UsualMonth } from "@/lib/usual-month";
import { cn, formatCompactMoney, formatWholeMoney } from "@/lib/utils";

const formatMonth = (month: string, style: "short" | "long" = "short") =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString("en-US", { month: style });

/** What a question about purchases came to. In the chat, and larger on the Plan page. */
export function AnswerPicture({ answer, isLarge = false }: { answer: Answer; isLarge?: boolean }) {
  if (answer.usual) return <UsualMonthPicture usual={answer.usual} isLarge={isLarge} />;
  if (answer.group === "month") return <Months answer={answer} isLarge={isLarge} />;
  return <Bars answer={answer} isLarge={isLarge} />;
}

function Bars({ answer: { rows, months, notShown }, isLarge }: { answer: Answer; isLarge: boolean }) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const palette = getCategoryPalette(designLanguage);
  // Under a month and a half, an average says less than what it came to
  const isAverage = months >= 1.5;
  const valueOf = (row: Answer["rows"][number]) => (isAverage ? row.perMonth : row.total);
  const shown = rows.filter((row) => valueOf(row) > 0).slice(0, isLarge ? 12 : 7);
  const rest = rows.length - shown.length + notShown;
  const most = Math.max(1, ...shown.map((row) => Math.max(valueOf(row), isAverage ? row.planned ?? 0 : 0)));
  const hasPlan = isAverage && shown.some(({ planned }) => planned);
  return (
    <div>
      <ul className={cn("grid", isLarge ? "gap-3" : "gap-2")}>
        {shown.map((row, index) => (
          <li key={row.name} className={cn("grid items-center gap-x-3", isLarge ? "grid-cols-[minmax(0,1fr)_auto] gap-y-1.5 sm:grid-cols-[11rem_minmax(0,1fr)_6rem]" : "grid-cols-[minmax(0,1fr)_auto] gap-y-1 text-[0.8125rem]")}>
            <span className="truncate">{row.name}</span>
            <span className={cn("text-right font-medium tabular-nums", isLarge && "sm:order-last")}>{formatWholeMoney(valueOf(row))}</span>
            <span aria-hidden="true" className={cn("relative col-span-2 block rounded-full bg-(--track)", isLarge ? "h-2.5 sm:col-span-1" : "h-1.5")}>
              <motion.span
                className="absolute inset-0 origin-left rounded-full"
                style={{ background: palette[index % palette.length] }}
                initial={{ scaleX: reduceMotion ? valueOf(row) / most : 0 }}
                animate={{ scaleX: valueOf(row) / most }}
                transition={{ duration: 0.55, delay: reduceMotion ? 0 : index * 0.035, ease: EASE_OUT }}
              />
              {hasPlan && row.planned ? (
                <span className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `calc(${Math.min(100, (row.planned / most) * 100)}% - 1px)` }} />
              ) : null}
            </span>
            {hasPlan && row.planned ? <span className="sr-only">{formatWholeMoney(row.planned)} planned</span> : null}
          </li>
        ))}
      </ul>
      <p className="mt-2.5 text-xs text-muted-foreground">
        {[isAverage ? `A month, on average over ${Math.round(months)} months` : "In all", hasPlan && "the mark is what you planned", rest > 0 && `${rest} smaller not shown`].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

function Months({ answer: { rows }, isLarge }: { answer: Answer; isLarge: boolean }) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const shown = rows.slice(isLarge ? -18 : -12);
  const most = Math.max(1, ...shown.map(({ total }) => total));
  return (
    <ul className={cn("flex items-end gap-1", isLarge ? "h-52 sm:gap-2" : "h-28")}>
      {shown.map(({ name, total }, index) => (
        <li key={name} className="flex h-full min-w-0 flex-1 flex-col justify-end text-center">
          {(shown.length <= 6 || isLarge) && <span className={cn("mb-1 truncate text-[0.6875rem] tabular-nums text-muted-foreground", shown.length > 8 && "max-sm:sr-only")}>{formatCompactMoney(total)}</span>}
          <motion.span
            aria-hidden="true"
            className="block w-full origin-bottom rounded-t"
            style={{ height: `${(Math.max(0, total) / most) * 76}%`, background: getTintColor(0.62, designLanguage) }}
            initial={{ scaleY: reduceMotion ? 1 : 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: 0.5, delay: reduceMotion ? 0 : index * 0.025, ease: EASE_OUT }}
          />
          <span className="mt-1 text-[0.6875rem] text-muted-foreground">
            {shown.length > 9 ? <><span aria-hidden="true">{formatMonth(name)[0]}</span><span className="sr-only">{formatMonth(name, "long")}, {formatWholeMoney(total)}</span></> : formatMonth(name)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const TOP = 10;
const BOTTOM = 24;
const LEFT = 44;
const RIGHT = 10;

/** This month as a line, over the space where months usually go. */
function UsualMonthPicture({ usual, isLarge }: { usual: UsualMonth; isLarge: boolean }) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const { today, days, low, middle, high, sofar, month, learnedFrom } = usual;
  const color = getTintColor(0.2, designLanguage);
  // From here on, as it usually goes
  const ahead = middle.slice(today).map((value) => sofar[today] + Math.max(0, value - middle[today]));
  const height = isLarge ? Math.round(Math.min(340, Math.max(220, width * 0.42))) : 150;
  const { high: ceiling, ticks } = getMoneyScale([0, ...high, ...ahead], isLarge ? 4 : 2);
  const inner = Math.max(1, width - LEFT - RIGHT);
  const toX = (day: number) => LEFT + (day / days) * inner;
  const toY = (value: number) => TOP + (1 - value / ceiling) * (height - TOP - BOTTOM);
  const line = (values: number[], from = 0) => values.map((value, index) => `${toX(from + index).toFixed(1)},${toY(value).toFixed(1)}`);
  const day = pointed ?? today;
  const value = day <= today ? sofar[day] : ahead[day - today];
  const point = (event: React.PointerEvent) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    setPointed(Math.min(days, Math.max(1, Math.round(((event.clientX - bounds.left - LEFT) / inner) * days))));
  };
  const name = formatMonth(month, isLarge ? "long" : "short");
  return (
    <div>
      <p className={cn("mb-1 flex flex-wrap justify-between gap-x-3 tabular-nums", isLarge ? "text-sm" : "text-[0.8125rem]")}>
        <span>
          <span className="text-muted-foreground">{day === today ? "By today" : `${name} ${day}`}{day > today && ", if it goes as usual"}</span>{" "}
          <span className="font-medium">{formatWholeMoney(value)}</span>
        </span>
        <span className="text-muted-foreground">usually {formatWholeMoney(low[day])} to {formatWholeMoney(high[day])}</span>
      </p>
      <div ref={ref} style={{ height }}>
        {width > 0 && (
          <svg
            width="100%"
            height={height}
            role="img"
            aria-label={`${formatWholeMoney(sofar[today])} spent by today. By now it’s usually between ${formatWholeMoney(low[today])} and ${formatWholeMoney(high[today])}.`}
            className="touch-pan-y select-none"
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={() => setPointed(null)}
          >
            {ticks.map((tick) => (
              <text key={tick} x={LEFT - 8} y={toY(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">{formatCompactMoney(tick)}</text>
            ))}
            <motion.path d={`M${line(high).join("L")}L${line(low).reverse().join("L")}Z`} fill={color} initial={{ opacity: 0 }} animate={{ opacity: 0.18 }} transition={{ duration: 0.6 }} />
            <path d={`M${line(middle).join("L")}`} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="1 6" strokeLinecap="round" />
            <line x1={toX(day)} x2={toX(day)} y1={TOP} y2={height - BOTTOM} stroke="var(--foreground)" opacity={0.18} />
            <path d={`M${line(ahead, today).join("L")}`} fill="none" stroke="var(--foreground)" strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" opacity={0.55} />
            <motion.path
              d={`M${line(sofar).join("L")}`}
              fill="none" stroke="var(--foreground)" strokeWidth={isLarge ? 3.5 : 2.5} strokeLinejoin="round" strokeLinecap="round"
              initial={{ pathLength: reduceMotion ? 1 : 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.9, ease: EASE_OUT }}
            />
            <circle cx={toX(day)} cy={toY(value)} r={isLarge ? 7 : 5} fill="var(--foreground)" stroke="var(--background)" strokeWidth={2.5} />
            {[1, 8, 15, 22, days].map((mark, index) => (
              <text key={mark} x={toX(mark)} y={height - 6} textAnchor={index === 4 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">{mark}</text>
            ))}
          </svg>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">The band is where your last {learnedFrom} months went.</p>
    </div>
  );
}
