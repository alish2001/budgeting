"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, ClipboardPaste, Copy, CopyCheck, FileUp, Landmark, Minus, Plus, X } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { FIELD_CLASS } from "@/components/dashboard/form-fields";
import { LensBubbles } from "@/components/dashboard/lens-bubbles";
import { GuessMark, LensCategories, LensRow } from "@/components/dashboard/lens-categories";
import { LensFlow } from "@/components/dashboard/lens-flow";
import { Money } from "@/components/dashboard/money";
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
  readLens,
  type Lens,
  type LensNode,
} from "@/lib/lens";
import { LENS_PROMPT } from "@/lib/lens-prompt";
import { createSampleLens } from "@/lib/lens-sample";
import { hasTags } from "@/lib/spending-tags";
import { describeWithFile } from "@/lib/tagged-file";
import { useStage, type ExploreRequest } from "@/lib/assistant/stage";
import { useBudget } from "@/lib/budget-context";
import { usePurchases } from "@/lib/purchases";
import { useElementWidth } from "@/lib/use-element-width";
import { cn, formatMoney } from "@/lib/utils";

/** A year is about 300 KB. */
const MAX_BYTES = 8_000_000;

/** The purchases under Transactions from any distance, with what an AI said about them on top. */
export function LensView() {
  const { state, spending, updateSpending } = useBudget();
  const { openBank, openLunchMoney } = useDetailDialogs();
  const purchases = usePurchases();
  const [sample, setSample] = useState<Lens | null>(null);
  const [isDescribing, setIsDescribing] = useState(false);
  const [loads, setLoads] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lens = sample ?? purchases;
  const isTagged = hasTags(spending.tags);

  const read = useCallback(
    (text: string) => {
      const result = readLens(text);
      if ("error" in result) return setError(result.error);
      const { log, added, leftOut } = describeWithFile(state, spending, result.lens);
      updateSpending(log, "Added tags to your spending", { announce: true });
      // Somewhere in the old one means nothing in the new one.
      rememberPlace("all", "replaceState");
      setLoads((count) => count + 1);
      setError(null);
      setSample(null);
      setIsDescribing(false);
      const say = (count: number, what: string) => `${count.toLocaleString("en-US")} ${count === 1 ? "purchase" : "purchases"} ${what}`;
      setMessage(
        [
          added > 0 && say(added, "from the file went into Transactions."),
          leftOut > 0 && say(leftOut, "in the file didn’t match any of yours."),
          result.skipped > 0 && say(result.skipped, "couldn’t be read."),
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
    },
    [state, spending, updateSpending],
  );

  const readFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (file.size > MAX_BYTES) return setError("That file is too large to be tagged spending.");
      read(await file.text());
    },
    [read],
  );

  // Pasting and dropping work anywhere on the page.
  useEffect(() => {
    const isElsewhere = (target: EventTarget | null) =>
      target instanceof HTMLElement && Boolean(target.closest("input, textarea, [role=dialog]"));
    const handlePaste = (event: ClipboardEvent) => {
      if (isElsewhere(event.target)) return;
      const file = event.clipboardData?.files[0];
      const text = event.clipboardData?.getData("text/plain");
      if (file) void readFile(file);
      else if (text?.trim()) read(text);
    };
    const handleDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const handleDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void readFile(event.dataTransfer.files[0]);
    };
    document.addEventListener("paste", handlePaste);
    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("drop", handleDrop);
    return () => {
      document.removeEventListener("paste", handlePaste);
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("drop", handleDrop);
    };
  }, [read, readFile]);

  const showSample = () => {
    setError(null);
    setIsDescribing(false);
    rememberPlace("all", "replaceState");
    setSample(createSampleLens());
  };

  if (!lens || isDescribing) {
    return (
      <div className="mx-auto max-w-xl py-4 sm:py-10">
        {lens ? (
          <>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Describe your shops with AI</h2>
            <p className="mt-3 text-muted-foreground">
              It describes each shop once, from “Food” down to “Late-night pizza”. Later purchases
              there are described too.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">See your spending from any distance</h2>
            <p className="mt-3 text-muted-foreground">
              Bring in your purchases, then zoom in, zoom out and regroup as you like.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button className="pointer-coarse:h-11" onClick={openLunchMoney}>
                <Landmark /> Import from Lunch Money
              </Button>
              <Button variant="outline" className="pointer-coarse:h-11" onClick={openBank}>
                <FileUp /> Bank CSV file
              </Button>
              <Button variant="ghost" className="pointer-coarse:h-11" onClick={showSample}>
                Try it with made-up spending
              </Button>
            </div>
            <h2 className="mt-12 border-t border-border pt-8 text-lg font-semibold">Or have an AI bring them, described</h2>
          </>
        )}
        <TaggingSteps error={error} onText={read} onFile={readFile} />
        {lens && (
          <Button variant="ghost" className="-ml-4 mt-6 pointer-coarse:h-11" onClick={() => setIsDescribing(false)}>
            Back
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      {(error || message) && (
        <p role="status" className={cn("mb-4 text-sm", error ? "text-negative" : "text-muted-foreground")}>
          {error ?? message}
        </p>
      )}
      <LensExplorer key={`${loads}${sample ? "-sample" : ""}`} lens={lens} />
      <div className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <p className="max-w-prose">
          {sample
            ? "Made-up purchases, to show how it works."
            : isTagged
              ? "Your purchases from Transactions, described by an AI. Never part of a share link."
              : "Your purchases from Transactions, grouped by your categories. An AI can describe each shop in more detail."}
        </p>
        <div className="-mx-3 flex flex-wrap">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground pointer-coarse:h-11"
            onClick={() => (sample ? setSample(null) : setIsDescribing(true))}
          >
            {sample ? "Use my own" : isTagged ? "Update tags…" : "Describe with AI…"}
          </Button>
          {!sample && isTagged && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() => {
                setMessage(null);
                updateSpending({ ...spending, tags: undefined }, "Removed the tags", { announce: true });
              }}
            >
              Remove tags
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Tagging
// ---------------------------------------------------------------------------

interface TaggingStepsProps {
  error: string | null;
  onText: (text: string) => void;
  onFile: (file: File | undefined) => void;
}

function TaggingSteps({ error, onText, onFile }: TaggingStepsProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const [cannotPaste, setCannotPaste] = useState(false);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(LENS_PROMPT);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };

  const paste = async () => {
    try {
      onText(await navigator.clipboard.readText());
    } catch {
      setCannotPaste(true);
    }
  };

  return (
    <ol className="mt-6 flex flex-col gap-8">
      <li>
        <h3 className="font-medium">1. Ask Claude to sort your purchases</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Paste these instructions into Claude Code, or any AI that can see your transactions. That
          AI reads them; Oversight doesn’t send anything.
        </p>
        <Button variant="outline" className="mt-3 pointer-coarse:h-11" onClick={copyPrompt}>
          {copied === "yes" ? <CopyCheck /> : <Copy />}
          {copied === "yes" ? "Copied" : "Copy instructions"}
        </Button>
        {copied === "failed" && (
          <textarea
            readOnly
            aria-label="Instructions"
            value={LENS_PROMPT}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-3 h-40 w-full rounded-lg border border-input bg-background p-3 font-mono text-xs"
          />
        )}
      </li>
      <li>
        <h3 className="font-medium">2. Bring back what it made</h3>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-3 flex h-28 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-input px-4 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <FileUp className="size-4" aria-hidden="true" /> Drop the file here, or choose it
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json,text/plain"
          className="hidden"
          aria-label="Tagged spending file"
          onChange={(event) => {
            onFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-2">
          <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground pointer-coarse:h-11" onClick={paste}>
            <ClipboardPaste /> Paste it instead
          </Button>
          {cannotPaste && <p className="text-xs text-muted-foreground">Press ⌘V or Ctrl+V on this page.</p>}
        </div>
        <p role="alert" className="mt-1 text-sm text-negative empty:hidden">
          {error}
        </p>
      </li>
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Looking around
// ---------------------------------------------------------------------------

type Look = "bubbles" | "flow" | "categories";

const LOOKS: { value: Look; label: string }[] = [
  { value: "bubbles", label: "Bubbles" },
  { value: "flow", label: "Streams" },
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

function LensExplorer({ lens }: { lens: Lens }) {
  const [look, setLook] = useState<Look>("bubbles");
  const [angle, setAngle] = useState("");
  const [focusId, setFocusId] = useState(readPlace);
  const [asked, setAsked] = useState(2);
  const [active, setActive] = useState<LensNode | null>(null);
  const [picked, setPicked] = useState<LensNode | null>(null);

  const usedAngle = lens.angles.some(({ id }) => id === angle) ? angle : null;
  const tree = useMemo(() => buildLensTree(lens, usedAngle), [lens, usedAngle]);
  const focus = useMemo(() => findLensNode(tree, focusId) ?? tree, [tree, focusId]);
  const deepest = Math.max(1, focus.height);
  const detail = Math.min(asked, deepest);
  const span = useMemo(() => getLensSpan(lens.purchases), [lens]);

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
    else setPicked(picked?.id === node.id ? null : node);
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
  const perWeek = count / span.weeks;
  const trail = getLensTrail(focus);
  const activeId = active?.id ?? picked?.id ?? null;

  return (
    <div className="-mt-2 sm:-mt-8">
      <nav aria-label="Where you are" className="flex min-h-11 flex-wrap items-center text-sm">
        {outer && (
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
        )}
        {trail.map((node, index) => (
          <span key={node.id} className={cn("flex min-w-0 items-center", index === 0 && !outer && "-ml-1.5")}>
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
      <div className="mt-1 flex items-end justify-between gap-4">
        <Money whole value={focus.total} className="display-number block text-5xl font-semibold sm:text-6xl" />
        {lens.angles.length > 0 && (
          <label className="min-w-0 text-xs text-muted-foreground sm:flex sm:items-center sm:gap-2 sm:text-sm">
            <span className="mb-1 block shrink-0 sm:mb-0">Group by</span>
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
      <p className="mt-2 text-sm tabular-nums text-muted-foreground">
        {count.toLocaleString("en-US")} {count === 1 ? "purchase" : "purchases"}, {formatLensSpan(span.from, span.to)}
        {count > 1 && `. About ${formatMoney(Math.round(focus.total / count))} each`}
        {perWeek >= 1.5 && `, ${Math.round(perWeek)} a week`}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1">
        <Segmented label="Look" value={look} options={LOOKS} onChange={setLook} className="max-sm:w-full" />
        {look !== "bubbles" && <DetailControl value={detail} max={deepest} onChange={changeDetail} />}
      </div>

      {picked && <PurchaseCard lens={lens} node={picked} onClose={() => setPicked(null)} />}

      <div className="mt-4">
        {look === "bubbles" && (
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
        {look === "flow" && (
          <LensFlow
            focus={focus}
            detail={detail}
            activeId={activeId}
            onActivate={setActive}
            onOpen={open}
            onLeave={leave}
          />
        )}
        {look === "categories" && <LensCategories focus={focus} detail={detail} onOpen={open} />}
      </div>
    </div>
  );
}

/** Kept in the history entry rather than the address, which analytics can see. */
function readPlace(): string {
  const place: unknown = window.history.state?.lens;
  return typeof place === "string" ? place : "all";
}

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
  const height = Math.floor(Math.min(width, Math.max(320, tallest - 310), 680));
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
