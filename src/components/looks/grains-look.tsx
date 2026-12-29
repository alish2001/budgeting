"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { RotateCcw } from "lucide-react";
import { Money } from "@/components/dashboard/money";
import { css, hash, mix, toRgb, toRgbFromCss, type Rgb } from "@/components/dashboard/simulation-field";
import { getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getSubtreeItemTotal, getTopLevelCategories, getUnbudgetedAmount, isSavingsCategory } from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { resolveCategoryColor } from "@/lib/design-language";
import { projectNetWorth } from "@/lib/projection";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

interface Bin {
  id: string;
  name: string;
  /** Null for money nobody has decided about. */
  color: string | null;
  /** Money that stays yours, so it counts towards later. */
  isKept: boolean;
  count: number;
  /** To the dollar, where `count` is rounded to whole grains. */
  amount: number;
}

const FREE = "free";
const MOST_BINS = 6;
const UNITS = [5, 10, 20, 25, 50, 100, 250, 500, 1000];
const MOST_GRAINS = 820;

/** 0, 1, 2… as the middle, then either side of it, going out. */
function fromMiddle(order: number, across: number): number {
  const middle = (across - 1) / 2;
  return middle + (order % 2 === 1 ? -Math.ceil(order / 2) : order / 2);
}

interface Grain {
  x: number;
  y: number;
  vx: number;
  vy: number;
  bin: number;
  seed: number;
}

/** A month as loose sand: hold to scoop some up, let go to pour it somewhere else. */
export function GrainsLook() {
  const { state } = useBudget();
  const { designLanguage } = useDesignLanguage();

  const { bins, unit } = useMemo(() => {
    const categories = getTopLevelCategories(state)
      .map((category) => ({
        id: category.id,
        name: category.name,
        color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage) as string | null,
        isKept: isSavingsCategory(state, category.id),
        amount: getSubtreeItemTotal(state, category.id),
      }))
      .filter((row) => row.amount > 0)
      .sort((a, b) => b.amount - a.amount);
    const shown = categories.length > MOST_BINS ? categories.slice(0, MOST_BINS - 1) : categories;
    const rest = categories.slice(shown.length);
    if (rest.length > 0) {
      shown.push({ id: "rest", name: "Everything else", color: "#8a8f98", isKept: false, amount: rest.reduce((sum, row) => sum + row.amount, 0) });
    }
    shown.push({ id: FREE, name: "Up to you", color: null, isKept: true, amount: Math.max(0, getUnbudgetedAmount(state)) });
    const total = shown.reduce((sum, row) => sum + row.amount, 0);
    const unit = UNITS.find((amount) => total / amount <= MOST_GRAINS) ?? UNITS[UNITS.length - 1];
    return { unit, bins: shown.map((row): Bin => ({ ...row, count: Math.round(row.amount / unit) })) };
  }, [state, designLanguage]);

  const [counts, setCounts] = useState(() => bins.map((bin) => bin.count));
  const [inHand, setInHand] = useState(0);
  const [round, setRound] = useState(0);
  const pileRef = useRef<{ pour: (from: number, to: number, count: number) => void } | null>(null);

  const later = useMemo(() => {
    const { netWorth } = getNetWorthOutlook(state, 120);
    return (extra: number) => projectNetWorth({ ...netWorth, monthly: netWorth.monthly + extra, months: 120 })[120];
  }, [state]);
  const extra = bins.reduce((sum, bin, index) => sum + (bin.isKept ? (counts[index] - bin.count) * unit : 0), 0);
  const change = later(extra) - later(0);
  const isMoved = counts.some((count, index) => count !== bins[index].count);

  const changeCounts = useCallback((next: number[], held: number) => {
    setCounts(next);
    setInHand(held);
  }, []);

  return (
    <main className="flex h-dvh select-none flex-col overflow-hidden bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between px-4 sm:px-10">
        <Link href="/" className="delight-serif-display rounded-md text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Oversight
        </Link>
        <button
          type="button"
          disabled={!isMoved}
          onClick={() => {
            setCounts(bins.map((bin) => bin.count));
            setInHand(0);
            setRound(round + 1);
          }}
          className="flex h-11 items-center gap-2 rounded-full px-3 text-sm font-medium outline-none transition-opacity hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-0"
        >
          <RotateCcw className="size-4" /> Put it back
        </button>
      </header>

      <div className="shrink-0 px-4 pt-2 sm:px-10 sm:pt-6 squat:pt-0" aria-live="polite">
        <h1 className="text-sm text-muted-foreground sm:text-lg">
          {inHand > 0
            ? `${formatWholeMoney(inHand * unit)} a month in your hand`
            : !isMoved
              ? "In ten years you’d have"
              : change === 0
                ? "Moved around, and ten years from now looks the same"
                : `${formatWholeMoney(Math.abs(change))} ${change > 0 ? "more" : "less"} in ten years, for ${formatWholeMoney(Math.abs(extra))} a month ${change > 0 ? "kept" : "enjoyed now"}`}
        </h1>
        <Money
          whole
          value={later(extra)}
          className="display-number block text-[clamp(3rem,min(15vw,15svh),8rem)] font-semibold [--number-flow-mask-height:0.1em]"
        />
      </div>

      <Pile key={round} ref={pileRef} bins={bins} onChange={changeCounts} />

      <ul className="grid shrink-0 px-2 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-8" style={{ gridTemplateColumns: `repeat(${bins.length}, minmax(0, 1fr))` }}>
        {bins.map((bin, index) => {
          const moved = (counts[index] - bin.count) * unit;
          return (
            <li key={bin.id} className="min-w-0 px-0.5">
              <button
                type="button"
                aria-label={`${bin.name}, ${formatWholeMoney(bin.amount + moved)} a month. Use the left and right arrows to pour some into the next pile`}
                onKeyDown={(event) => {
                  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                  if (step === 0 || !bins[index + step]) return;
                  event.preventDefault();
                  pileRef.current?.pour(index, index + step, 5);
                }}
                className="w-full rounded-lg px-1 py-1 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block truncate text-xs text-muted-foreground sm:text-sm">{bin.name}</span>
                <Money whole value={bin.amount + moved} className="block text-sm font-semibold tabular-nums tracking-tight sm:text-2xl [--number-flow-mask-height:0.1em]" />
                <span className={"block h-4 text-xs tabular-nums text-muted-foreground"}>
                  {moved !== 0 && `${moved > 0 ? "+" : "−"}${formatWholeMoney(Math.abs(moved))}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="shrink-0 pb-3 text-center text-xs text-muted-foreground squat:hidden">
        Each grain is {formatMoney(unit)}. Hold a pile to scoop, let go over another to pour. Your plan stays as it is.
      </p>
    </main>
  );
}

function Pile({ bins, onChange, ref }: {
  bins: Bin[];
  onChange: (counts: number[], inHand: number) => void;
  ref: React.Ref<{ pour: (from: number, to: number, count: number) => void }>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let cell = 8;
    let frame = 0;
    let last = performance.now();
    let columns = 1;
    /** Grains in each pile, in the order they landed: the last ones lie on top. */
    const piles: Grain[][] = bins.map(() => []);
    let hand: Grain[] = [];
    const pointer = { x: 0, y: 0, isDown: false, from: -1, since: 0, taken: 0 };

    let id = 0;
    bins.forEach((bin, index) => {
      for (let grain = 0; grain < bin.count; grain += 1) {
        id += 1;
        piles[index].push({ x: NaN, y: NaN, vx: 0, vy: 0, bin: index, seed: id });
      }
    });

    const inset = () => (width < 640 ? 8 : 32);
    const binWidth = () => (width - inset() * 2) / bins.length;
    const centerOf = (index: number) => inset() + binWidth() * (index + 0.5);
    const binAt = (x: number) => Math.min(bins.length - 1, Math.max(0, Math.floor((x - inset()) / binWidth())));

    /** Where the nth grain of a pile rests. Rows fill from the middle, and the top is a heap, not a shelf. */
    const restAt = (index: number, order: number, total: number) => {
      // A heap this wide holds so much; whole rows go under it for the rest
      const heap = ((columns + 1) / 2) ** 2;
      const under = Math.max(0, Math.ceil((total - heap) / columns));
      const middle = (columns - 1) / 2;
      let row: number;
      let column: number;
      if (order < under * columns) {
        row = Math.floor(order / columns);
        column = fromMiddle(order % columns, columns);
      } else {
        let left = order - under * columns;
        let across = columns;
        row = under;
        while (left >= across && across > 1) {
          left -= across;
          across = Math.max(1, across - 2);
          row += 1;
        }
        column = (columns - across) / 2 + fromMiddle(left, across);
      }
      return { x: centerOf(index) + (column - middle) * cell, y: height - (row + 1) * cell };
    };

    const report = () => onChange(piles.map((pile) => pile.length), hand.length);

    const fit = () => {
      const wide = Math.min(binWidth() * 0.86, 230);
      const biggest = Math.max(...bins.map((bin) => bin.count), 1);
      // As large as the tallest pile allows, with room above to carry sand over
      cell = Math.max(3, Math.min(14, Math.sqrt((wide * height * 0.76) / (biggest * 1.35))));
      columns = Math.max(3, Math.floor(wide / cell));
      if (columns % 2 === 0) columns -= 1;
    };

    const release = () => {
      if (!pointer.isDown) return;
      pointer.isDown = false;
      const to = binAt(pointer.x);
      hand.forEach((grain) => {
        grain.bin = to;
        piles[to].push(grain);
      });
      hand = [];
      report();
    };

    const step = (time: number) => {
      const passed = Math.min(32, time - last) / 1000;
      last = time;
      if (pointer.isDown && pointer.from >= 0) {
        // Slowly at first, so a few grains are easy, then by the handful
        const held = (time - pointer.since) / 1000;
        const wanted = Math.floor(1 + held * 14 + held ** 2.4 * 26);
        let didTake = false;
        while (pointer.taken < wanted && piles[pointer.from].length > 0) {
          hand.push(piles[pointer.from].pop()!);
          pointer.taken += 1;
          didTake = true;
        }
        if (didTake) report();
      }
      piles.forEach((pile, index) =>
        pile.forEach((grain, order) => {
          const rest = restAt(index, order, pile.length);
          if (Number.isNaN(grain.x)) {
            // First pour: each falls in its own time
            grain.x = rest.x;
            grain.y = reduceMotion ? rest.y : -20 - order * 1.6 - hash(grain.seed, 3) * height * 0.9;
          }
          grain.vx = 0;
          grain.x += (rest.x - grain.x) * (1 - Math.exp(-11 * passed));
          if (grain.y < rest.y - 0.5) {
            grain.vy += 2600 * passed;
            grain.y += grain.vy * passed;
            if (grain.y >= rest.y) {
              grain.y = rest.y;
              grain.vy = 0;
            }
          } else {
            grain.y += (rest.y - grain.y) * (1 - Math.exp(-20 * passed));
            grain.vy = 0;
          }
        }),
      );
      const radius = Math.sqrt(hand.length) * cell * 0.62;
      hand.forEach((grain, order) => {
        // A loose ball around the finger, turning a little
        const angle = order * 2.39996 + time / 900;
        const away = Math.sqrt((order + 0.5) / hand.length) * radius;
        const pull = 1 - Math.exp(-(9 + hash(grain.seed, 5) * 12) * passed);
        grain.x += (pointer.x + Math.cos(angle) * away - cell / 2 - grain.x) * pull;
        grain.y += (pointer.y - radius - 18 + Math.sin(angle) * away - grain.y) * pull;
        grain.vy = 0;
      });
    };

    const draw = () => {
      const ink = toRgbFromCss(getComputedStyle(canvas).color);
      context.clearRect(0, 0, width, height);
      const over = pointer.isDown ? binAt(pointer.x) : -1;
      bins.forEach((_, index) => {
        context.fillStyle = css(ink, index === over ? 0.45 : 0.14);
        context.fillRect(centerOf(index) - (columns * cell) / 2 - cell / 2, height - 1, columns * cell, 1);
      });
      const paint = (grain: Grain) => {
        const color: Rgb = bins[grain.bin].color ? toRgb(bins[grain.bin].color!) : mix(ink, [128, 132, 140], 0.25);
        const shade = hash(grain.seed, 9);
        context.fillStyle = css(mix(color, ink, shade * 0.22), 0.72 + shade * 0.28);
        const gap = cell > 6 ? 1.5 : 1;
        context.fillRect(grain.x - cell / 2, grain.y, cell - gap, cell - gap);
      };
      piles.forEach((pile) => pile.forEach(paint));
      hand.forEach(paint);
    };

    const tick = (time: number) => {
      step(time);
      draw();
      frame = requestAnimationFrame(tick);
    };

    const place = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
    };
    const down = (event: PointerEvent) => {
      place(event);
      canvas.setPointerCapture(event.pointerId);
      Object.assign(pointer, { isDown: true, from: binAt(pointer.x), since: performance.now(), taken: 0 });
    };
    const moved = (event: PointerEvent) => {
      place(event);
      // Leaving the pile is done scooping
      if (pointer.isDown && binAt(pointer.x) !== pointer.from) pointer.from = -1;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", moved);
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);

    const handle = {
      pour: (from: number, to: number, count: number) => {
        const poured = piles[from].splice(Math.max(0, piles[from].length - count));
        poured.forEach((grain) => {
          grain.bin = to;
          grain.y = Math.min(grain.y, height * 0.2);
          piles[to].push(grain);
        });
        report();
      },
    };
    if (typeof ref === "function") ref(handle);
    else if (ref) ref.current = handle;

    const resizing = new ResizeObserver(([{ contentRect }]) => {
      width = contentRect.width;
      height = contentRect.height;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.setTransform(density, 0, 0, density, 0, 0);
      fit();
    });
    resizing.observe(canvas);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", moved);
      canvas.removeEventListener("pointerup", release);
      canvas.removeEventListener("pointercancel", release);
    };
  }, [bins, onChange, reduceMotion, ref]);

  return <canvas ref={canvasRef} aria-hidden="true" className="min-h-0 w-full flex-1 cursor-grab touch-none active:cursor-grabbing" />;
}
