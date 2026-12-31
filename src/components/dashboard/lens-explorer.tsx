"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Minus, Plus, X } from "lucide-react";
import { FIELD_CLASS } from "@/components/dashboard/form-fields";
import { LensBubbles } from "@/components/dashboard/lens-bubbles";
import { GuessMark, LensCategories, LensRow } from "@/components/dashboard/lens-categories";
import { LensFlow } from "@/components/dashboard/lens-flow";
import { Hero, type HeroStat } from "@/components/dashboard/plan-hero";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  buildLensTree,
  findLensNode,
  formatLensDate,
  formatLensSpan,
  getLensFocus,
  getLensSpan,
  getLensTrail,
  getTags,
  keepHues,
  type Lens,
  type LensNode,
} from "@/lib/lens";
import { useStage, type ExploreRequest } from "@/lib/assistant/stage";
import { useElementWidth } from "@/lib/use-element-width";
import { cn, formatMoney } from "@/lib/utils";

export type Look = "bubbles" | "flow" | "categories";

const LOOKS: { value: Look; label: string }[] = [
  { value: "flow", label: "Streams" },
  { value: "bubbles", label: "Bubbles" },
  { value: "categories", label: "Categories" },
];

/** As far along a kind as there is something to see. */
function findKind(tree: LensNode, kind: string[]): LensNode {
  let node = tree;
  for (const name of kind) {
    const wanted = name.toLowerCase();
    let next: LensNode | undefined;
    // Nearest first, so "Coffee" is found inside Food too
    for (let level = node.children; level.length > 0 && !next; level = level.flatMap(({ children }) => children)) {
      next = level.find(({ label }) => label.toLowerCase() === wanted);
    }
    if (!next || next.children.length === 0) break;
    node = next;
  }
  return node === tree ? tree : getLensFocus(node);
}

interface LensExplorerProps {
  lens: Lens;
  look: Look;
  onLookChange: (look: Look) => void;
  /** Before the figure: "You spent". */
  headline: string;
  stats: HeroStat[];
  /** What was saved and what's left, to finish the streams with. */
  unspent?: { id: string; label: string; total: number; tint: string }[];
  /** For the plan's own spending: its streams start at income. */
  plannedStreams?: React.ReactNode;
  heroRef?: React.Ref<HTMLDivElement>;
}

/** The same money as streams, bubbles or categories, from any distance. */
export function LensExplorer({ lens, look, onLookChange: setLook, headline, stats, unspent, plannedStreams, heroRef }: LensExplorerProps) {
  const [angle, setAngle] = useState("");
  const [focusId, setFocusId] = useState(readPlace);
  const [asked, setAsked] = useState(2);
  const [active, setActive] = useState<LensNode | null>(null);
  const [picked, setPicked] = useState<LensNode | null>(null);
  const [shownLens, setShownLens] = useState(lens);
  // Other days, or the plan instead: what was pointed at isn't there any more
  if (shownLens !== lens) {
    setShownLens(lens);
    setPicked(null);
    setActive(null);
  }

  const usedAngle = lens.angles.some(({ id }) => id === angle) ? angle : null;
  const tree = useMemo(() => keepHues(buildLensTree(lens, usedAngle)), [lens, usedAngle]);
  const isPlannedStreams = look === "flow" && plannedStreams !== undefined;
  const focus = useMemo(
    () => (isPlannedStreams ? tree : (findLensNode(tree, focusId) ?? tree)),
    [tree, focusId, isPlannedStreams],
  );
  const deepest = Math.max(1, focus.height);
  const detail = Math.min(asked, deepest);
  const isPlanned = plannedStreams !== undefined;
  const span = useMemo(() => (isPlanned || lens.purchases.length === 0 ? null : getLensSpan(lens.purchases)), [lens, isPlanned]);

  const changeDetail = useCallback(
    (value: number) => setAsked(Math.min(deepest, Math.max(1, value))),
    [deepest],
  );

  const show = useCallback((id: string) => {
    setFocusId(id);
    setPicked(null);
    setActive(null);
  }, []);

  // Each step gets a place in the browser's history, so its back button steps out again.
  const goTo = useCallback(
    (node: LensNode) => {
      if (node.id !== readPlace()) rememberPlace(node.id, "pushState");
      show(node.id);
    },
    [show],
  );

  // Zooming passes many places, and going back through each would be a chore.
  const arrive = useCallback(
    (node: LensNode) => {
      rememberPlace(node.id, readPlace() === "all" ? "pushState" : "replaceState");
      show(node.id);
    },
    [show],
  );

  useEffect(() => {
    const handlePopState = () => show(readPlace());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [show]);

  // The assistant shows something here
  const request = useStage("explore");
  const follow = useEffectEvent(({ kind, look: wanted }: ExploreRequest) => {
    if (wanted) setLook(wanted);
    setAngle("");
    goTo(findKind(buildLensTree(lens, null), kind));
  });
  useEffect(() => {
    if (!request) return;
    // A step at a time, so it's clear where it is going
    const timers = Array.from({ length: Math.max(1, request.kind.length) }, (_, index) =>
      window.setTimeout(() => follow({ ...request, kind: request.kind.slice(0, index + 1) }), 120 + index * 650));
    timers.push(window.setTimeout(request.onShown, 500 + timers.length * 650));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [request]);

  const open = (node: LensNode) => {
    if (node.children.length > 0) goTo(getLensFocus(node));
    else if (!isPlanned) setPicked(picked?.id === node.id ? null : node);
  };

  // Groups holding a single group were skipped on the way in, so skip them on the way out.
  let outer = focus.parent;
  while (outer?.parent && getLensFocus(outer) !== outer) outer = outer.parent;

  const leave = useCallback(() => {
    if (picked) return setPicked(null);
    if (outer) goTo(outer);
  }, [goTo, outer, picked]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      if (event.key === "Escape") leave();
      // Bubbles have their own, for zooming.
      else if (look === "bubbles") return;
      else if (event.key === "+" || event.key === "=") changeDetail(detail + 1);
      else if (event.key === "-") changeDetail(detail - 1);
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [changeDetail, detail, leave, look]);

  const count = focus.purchases.filter(({ amount }) => amount > 0).length;
  const perWeek = span ? count / span.weeks : 0;
  const trail = getLensTrail(focus);
  const activeId = active?.id ?? picked?.id ?? null;

  const noun = isPlanned ? ["item", "items in your plan"] : ["purchase", "purchases"];
  const isEmpty = tree.purchases.length === 0;

  return (
    <div>
      <div ref={heroRef}>
        <Hero headline={focus.depth > 0 ? `${headline} on ${focus.label}` : headline} value={focus.total} stats={stats} />
      </div>
      {!isPlannedStreams && !isEmpty && (
        <p className="mt-3 text-sm tabular-nums text-muted-foreground">
          {count.toLocaleString("en-US")} {count === 1 ? noun[0] : noun[1]}
          {span && `, ${formatLensSpan(span.from, span.to)}`}
          {!isPlanned && count > 1 && `. About ${formatMoney(Math.round(focus.total / count))} each`}
          {perWeek >= 1.5 && `, ${Math.round(perWeek)} a week`}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        <Segmented label="Look" value={look} options={LOOKS} onChange={setLook} className="max-sm:w-full" />
        {!isEmpty && look !== "bubbles" && !isPlannedStreams && <DetailControl value={detail} max={deepest} onChange={changeDetail} />}
        {!isEmpty && lens.angles.length > 0 && (
          <label className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground max-sm:w-full sm:ml-auto">
            <span className="shrink-0">Group by</span>
            <select
              value={usedAngle ?? ""}
              onChange={(event) => {
                setAngle(event.target.value);
                goTo(tree);
              }}
              className={cn(FIELD_CLASS, "sm:w-auto")}
            >
              <option value="">Kind</option>
              {lens.angles.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {outer && (
        <nav aria-label="Where you are" className="mt-3 flex min-h-11 flex-wrap items-center text-sm">
          <Button
            variant="outline"
            size="sm"
            className="mr-2 pointer-coarse:h-11"
            aria-label={`Back to ${outer.label}`}
            title="Back (Esc)"
            onClick={() => goTo(outer)}
          >
            <ArrowLeft /> Back
          </Button>
          {trail.map((node, index) => (
            <span key={node.id} className="flex min-w-0 items-center">
              {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
              <button
                type="button"
                onClick={() => goTo(node)}
                aria-current={node === focus ? "page" : undefined}
                className={cn(
                  "min-h-9 max-w-56 truncate rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                  node === focus ? "font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {node.label}
              </button>
            </span>
          ))}
        </nav>
      )}

      {picked && <PurchaseCard lens={lens} node={picked} onClose={() => setPicked(null)} />}

      <div className="mt-4">
        {!isEmpty && look === "bubbles" && (
          <div className="grid gap-x-10 gap-y-6 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
            <BubbleStage>
              {(width, height) => (
                <LensBubbles
                  tree={tree}
                  focus={focus}
                  width={width}
                  height={height}
                  activeId={activeId}
                  onActivate={setActive}
                  onOpen={open}
                  onLeave={leave}
                  onArrive={arrive}
                />
              )}
            </BubbleStage>
            <div>
              {/* Names what's under the pointer, since small bubbles can't. */}
              <p aria-hidden="true" className="flex h-8 items-center gap-2 text-sm text-muted-foreground pointer-coarse:hidden">
                {active ? (
                  <>
                    <span className="min-w-0 truncate font-medium text-foreground">{active.label}</span>
                    <span className="shrink-0 tabular-nums">{formatMoney(active.total)}</span>
                    {active.isGuess && <GuessMark />}
                  </>
                ) : (
                  "Scroll to move in and out, or click a bubble."
                )}
              </p>
              <PartList key={focus.id} focus={focus} activeId={activeId} onOpen={open} onActivate={setActive} />
            </div>
          </div>
        )}
        {isEmpty && !isPlannedStreams && (
          <p className="hatched flex min-h-48 items-center justify-center rounded-2xl border border-border p-6 text-center text-sm text-muted-foreground">
            <span className="rounded bg-background px-2">
              {isPlanned ? "No spending in your plan yet." : "No purchases on these days."}
            </span>
          </p>
        )}
        {isPlannedStreams && plannedStreams}
        {!isEmpty && look === "flow" && !isPlannedStreams && (
          <LensFlow
            focus={focus}
            detail={detail}
            activeId={activeId}
            onActivate={setActive}
            onOpen={open}
            onLeave={leave}
            unspent={focus === tree ? unspent : undefined}
          />
        )}
        {!isEmpty && look === "categories" && <LensCategories focus={focus} detail={detail} onOpen={open} />}
      </div>
    </div>
  );
}

/** Kept in the history entry rather than the address, which analytics can see. */
function readPlace(): string {
  const place: unknown = window.history.state?.lens;
  return typeof place === "string" ? place : "all";
}

/** All the way out again, for when somewhere in the old purchases means nothing in the new ones. */
export const forgetPlace = () => rememberPlace("all", "replaceState");

function rememberPlace(id: string, how: "pushState" | "replaceState") {
  window.history[how]({ lens: id }, "", window.location.href);
}

const LISTED_AT_FIRST = 9;

function PartList({
  focus,
  activeId,
  onOpen,
  onActivate,
}: {
  focus: LensNode;
  activeId: string | null;
  onOpen: (node: LensNode) => void;
  onActivate: (node: LensNode | null) => void;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const listed = showsAll ? focus.children : focus.children.slice(0, LISTED_AT_FIRST);
  return (
    <>
      <ul>
        {listed.map((node) => (
          <li key={node.id}>
            <LensRow node={node} whole={focus.total} isActive={activeId === node.id} onOpen={onOpen} onActivate={onActivate} />
          </li>
        ))}
      </ul>
      {listed.length < focus.children.length && (
        <Button variant="ghost" size="sm" className="-ml-3 mt-1 text-muted-foreground pointer-coarse:h-11" onClick={() => setShowsAll(true)}>
          Show all {focus.children.length}
        </Button>
      )}
    </>
  );
}

/** As large as fits beside the list without scrolling. */
function BubbleStage({ children }: { children: (width: number, height: number) => React.ReactNode }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tallest, setTallest] = useState(() => window.innerHeight);
  useEffect(() => {
    const handleResize = () => setTallest(window.innerHeight);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);
  const height = Math.floor(Math.min(width, Math.max(320, tallest - 420), 680));
  return (
    <div ref={ref} className="min-w-0">
      {width > 0 && children(Math.floor(width), height)}
    </div>
  );
}

function DetailControl({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="flex min-w-60 items-center gap-1 max-sm:w-full">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Less detail"
        title="Less detail (−)"
        className="pointer-coarse:size-11"
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </Button>
      <Slider
        aria-label="Detail"
        min={1}
        max={Math.max(2, max)}
        step={1}
        value={[value]}
        disabled={max <= 1}
        onValueChange={([next]) => onChange(next)}
        className="min-w-28 flex-1"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="More detail"
        title="More detail (+)"
        className="pointer-coarse:size-11"
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </Button>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        Detail {value} of {max}
      </span>
    </div>
  );
}

/** One purchase, and everything the AI had to say about it. */
function PurchaseCard({ lens, node, onClose }: { lens: Lens; node: LensNode; onClose: () => void }) {
  const purchase = node.purchases[0];
  const { path, tags, unsure } = getTags(lens, purchase);
  const angles = lens.angles.filter(({ id }) => tags[id]);
  return (
    <section
      aria-label={node.label}
      className="sticky top-16 z-20 mt-4 rounded-xl border border-border bg-popover p-4 shadow-lg"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium">
            <span className="min-w-0 truncate">{purchase.merchant}</span>
            {unsure && <GuessMark />}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {formatLensDate(purchase.date)}, {path.join(" › ")}
          </p>
        </div>
        <span className="font-semibold tabular-nums">{formatMoney(purchase.amount)}</span>
        <Button variant="ghost" size="icon-sm" className="-mr-1 -mt-1 pointer-coarse:size-11" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      {(angles.length > 0 || purchase.note) && (
        <p className="mt-2 text-sm">
          {angles.map(({ id }) => tags[id]).join(" · ")}
          {angles.length > 0 && purchase.note && " · "}
          {purchase.note}
        </p>
      )}
      {purchase.label !== purchase.merchant && (
        <p className="mt-1 truncate text-xs text-muted-foreground">On your statement: {purchase.label}</p>
      )}
    </section>
  );
}
