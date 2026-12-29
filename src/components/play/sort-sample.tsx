"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import { AskBar } from "@/components/play/ask-bar";
import { Dots, type Dot } from "@/components/play/dots";
import { useWindowHeight } from "@/components/play/use-window-height";
import { PlayFrame } from "@/components/play/frame";
import { useDesignLanguage } from "@/lib/design-language-context";
import { LEDGER, sum, type Purchase } from "@/lib/play/ledger";
import {
  REMAINDER,
  SPLITS,
  arrange,
  canFix,
  getFiner,
  pile,
  readSplit,
  setKnown,
  split,
  type By,
  type Fixes,
} from "@/lib/play/split";
import { useElementWidth } from "@/lib/use-element-width";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

/** The last three months. Rent is left out: three dots would be most of the picture. */
const PURCHASES = LEDGER.filter(({ month, shop }) => month >= "2026-10" && shop.name !== "Rent");
setKnown(PURCHASES);

interface View {
  title: string;
  by: By;
  /** Everything, or the group someone went into. */
  ids: Set<string> | null;
}

const START: View = { title: "Everything since October", by: "kind", ids: null };
const LABEL = 46;

export function SortSample() {
  const { designLanguage } = useDesignLanguage();
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [views, setViews] = useState<View[]>([START]);
  const [selected, setSelected] = useState<string | null>(null);
  const [fixes, setFixes] = useState<Fixes>({});
  const [problem, setProblem] = useState<string | null>(null);
  const view = views.at(-1)!;
  const windowHeight = useWindowHeight();
  // Whatever is left between the title and the bar
  const height = Math.max(width < 640 ? 400 : 250, Math.min(560, windowHeight - (width < 640 ? 440 : windowHeight < 736 ? 330 : 370)));

  const shown = useMemo(() => (view.ids ? PURCHASES.filter(({ id }) => view.ids!.has(id)) : PURCHASES), [view.ids]);
  const groups = useMemo(() => split(shown, view.by, fixes), [shown, view.by, fixes]);

  const { places, circles } = useMemo(() => {
    const places = new Map<string, Dot>();
    if (width === 0) return { places, circles: [] };
    // Area for money, so twice the price is twice the dot
    const piles = groups.map(({ purchases }) => pile(purchases.map(({ amount }) => Math.sqrt(amount))));
    const { circles, scale } = arrange(piles.map(({ radius }) => radius), width, height, LABEL);
    groups.forEach(({ purchases }, index) => {
      const color = getTintColor(groups.length === 1 ? 0.4 : index / (groups.length - 1), designLanguage);
      purchases.forEach(({ id }, place) => {
        const spot = piles[index].spots[place];
        places.set(id, {
          x: circles[index].x + spot.x * scale,
          y: circles[index].y + spot.y * scale,
          r: Math.max(1.5, spot.r * scale),
          color,
        });
      });
    });
    return { places, circles };
  }, [groups, width, height, designLanguage]);

  const go = (next: View) => {
    setViews([...views, next]);
    setSelected(null);
    setProblem(null);
  };
  const ask = (said: string) => {
    const by = readSplit(said, view.by);
    if (!by) {
      return setProblem(
        /\b(more|finer|deeper|detail\w*|further)\b/i.test(said)
          ? "That’s every shop already. Tap a dot to see a single purchase."
          : "This sample can’t split it that way. Try who it was for, or a word like coffee.",
      );
    }
    go({ ...view, by });
  };
  const enter = (name: string, purchases: Purchase[]) => {
    const coarse = typeof view.by === "object" || !["kind", "part"].includes(view.by as string);
    go({ title: name, by: coarse ? "part" : (getFiner(view.by) ?? "shop"), ids: new Set(purchases.map(({ id }) => id)) });
  };

  const picked = selected ? PURCHASES.find(({ id }) => id === selected) : undefined;
  const finer = getFiner(view.by);
  const ideas = [
    ...(finer ? ["More detail"] : []),
    // Finer kinds of thing lead back to the plain ones
    ...(view.by === "kind" ? [] : ["What kind of thing?"]),
    ...SPLITS.filter(({ by }) => by !== view.by && by !== "shop" && by !== "kind").map(({ say }) => say),
    "Coffee and the rest",
  ];

  return (
    <PlayFrame name="Sort" real="An AI would tag each shop once, like this in advance, so new splits take no waiting and cost nothing. Splits you type are read by simple rules here.">
      <div className="flex items-end gap-2 pt-1 sm:pt-4 beside:pt-0">
        {views.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setViews(views.slice(0, -1));
              setSelected(null);
              setProblem(null);
            }}
            aria-label="Back"
            className="-ml-3 flex size-11 shrink-0 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="size-5" />
          </button>
        )}
        <h1 className="min-w-0 text-balance text-[clamp(1.75rem,5vw,3.25rem)] font-semibold leading-tight tracking-[-0.04em] beside:text-3xl">
          {view.title}
        </h1>
      </div>
      <p className="mt-1 text-base text-muted-foreground sm:text-lg">
        {formatWholeMoney(sum(shown))} in {shown.length} purchases{view.ids ? "" : ", rent aside"}. Each dot is one.
      </p>

      <div className="min-h-[5.5rem] pt-3 sm:min-h-20 beside:min-h-14 beside:pt-1">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={selected ?? "none"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            {picked ? (
              <Picked
                purchase={picked}
                by={view.by}
                groups={groups.map(({ name }) => name).filter((name) => name !== REMAINDER)}
                group={groups.find(({ purchases }) => purchases.includes(picked))?.name ?? ""}
                onFix={(name) => {
                  if (!canFix(view.by)) return;
                  setFixes({ ...fixes, [picked.shop.name]: { ...fixes[picked.shop.name], [view.by]: name } });
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Tap a dot to see the purchase, or a name to go inside it.</p>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div ref={ref} className="relative" style={{ height }}>
        <Dots purchases={PURCHASES} places={places} selected={selected} width={width} height={height} onPick={setSelected} />
        {circles.length === groups.length &&
          groups.map(({ name, total, purchases }, index) => (
            <motion.button
              key={`${views.length}-${name}`}
              type="button"
              onClick={() => enter(name, purchases)}
              disabled={groups.length === 1 || purchases.length < 2}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.25 + index * 0.04, ease: EASE_OUT }}
              className="absolute flex min-h-11 w-32 -translate-x-1/2 flex-col items-center justify-end rounded-lg pb-1.5 text-center text-[13px] leading-tight outline-none enabled:hover:underline enabled:hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring sm:w-40 sm:text-sm"
              style={{ left: circles[index].x, top: circles[index].y - circles[index].r - LABEL }}
            >
              <span className="line-clamp-1 max-w-full">{name}</span>
              <span className="font-semibold tabular-nums">{formatWholeMoney(total)}</span>
            </motion.button>
          ))}
      </div>

      <div className="sticky bottom-0 z-10 -mx-5 bg-gradient-to-t from-background from-80% to-transparent px-5 pb-2 pt-4 sm:-mx-8 sm:px-8">
        <AskBar
          label="Split it another way"
          placeholder="Split it by…"
          ideas={ideas}
          problem={problem}
          onAsk={ask}
          color={getTintColor(0.4, designLanguage)}
        />
      </div>
    </PlayFrame>
  );
}

function Picked({
  purchase: { shop, amount, month, day },
  by,
  group,
  groups,
  onFix,
}: {
  purchase: Purchase;
  by: By;
  group: string;
  groups: string[];
  onFix: (group: string) => void;
}) {
  const date = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, day));
  const others = canFix(by) ? groups.filter((name) => name !== group) : [];
  return (
    <div>
      <p className="text-lg">
        <span className="font-semibold">{shop.name}</span>, <span className="tabular-nums">{formatMoney(amount)}</span>
        <span className="text-muted-foreground"> on {date}</span>
      </p>
      {others.length > 0 && (
        <div className="-mx-5 flex items-center gap-x-1 overflow-x-auto whitespace-nowrap px-5 text-sm [scrollbar-width:none] sm:mx-0 sm:px-0">
          <span className="mr-2 text-muted-foreground">Not {group}? Move every {shop.name} to</span>
          {others.slice(0, 5).map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onFix(name)}
              className="min-h-11 rounded-full px-3 font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
