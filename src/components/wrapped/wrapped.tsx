"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Download, Pause, Play, RotateCcw, X } from "lucide-react";
import { Money } from "@/components/dashboard/money";
import { OldTaggedFile } from "@/components/dashboard/old-tagged-file";
import { Button } from "@/components/ui/button";
import { drawPicture } from "@/components/wrapped/wrapped-picture";
import { toRgb, WrappedField, type Rgb } from "@/components/wrapped/wrapped-field";
import { getCategoryPalette } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { readLens } from "@/lib/lens";
import { useOwner } from "@/lib/account";
import { BackendSync } from "@/lib/backend-sync";
import { BudgetProvider, useBudget } from "@/lib/budget-context";
import { HAS_BACKEND } from "@/lib/has-backend";
import { describePurchases, usePurchases } from "@/lib/purchases";
import { useSyncStatus } from "@/lib/sync-status";
import { describeWithFile } from "@/lib/tagged-file";
import { getViewHref, readFrom } from "@/lib/url-state";
import {
  arrangeBig,
  arrangeCash,
  arrangeFavourite,
  arrangeGuess,
  arrangeKinds,
  arrangeMonths,
  arrangeOpening,
  arrangePlaces,
  arrangeYou,
  getUsualSide,
  type Area,
  type Layout,
  type Stage,
} from "@/lib/wrapped/layout";
import { createSampleYear } from "@/lib/wrapped/sample";
import {
  FEWEST_PURCHASES,
  getCash,
  getMonthName,
  getWeekdayName,
  getWrapped,
  type WrappedStory,
} from "@/lib/wrapped/story";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

type Scene = "opening" | "cash" | "months" | "kinds" | "guess" | "favourite" | "places" | "big" | "you";

/** Seconds before it moves on by itself. The rest wait for you. */
const LASTS: Partial<Record<Scene, number>> = { cash: 8, months: 9, kinds: 9, favourite: 8.5, places: 9, big: 7.5 };
const MAX_BYTES = 8_000_000;

function getScenes(story: WrappedStory): Scene[] {
  const scenes: (Scene | false)[] = [
    "opening",
    "cash",
    story.months.length > 1 && "months",
    story.kinds.length > 1 && "kinds",
    story.guesses.length > 0 && "guess",
    story.favourite !== null && "favourite",
    story.placeCount > 0 && "places",
    story.big !== null && "big",
    "you",
  ];
  return scenes.filter((scene) => scene !== false);
}

const noChange = () => () => {};

/** Waits for the browser, since whose year it is depends on what's stored there. */
export function Wrapped() {
  const isReady = useSyncExternalStore(noChange, () => true, () => false);
  if (!isReady) return <main className="h-dvh bg-background" />;
  return (
    <BudgetProvider>
      <WrappedLoader />
      <OldTaggedFile />
      {/* Its notes are for the pages where things get changed */}
      {HAS_BACKEND && <div hidden><BackendSync /></div>}
    </BudgetProvider>
  );
}

function WrappedLoader() {
  const { state: plan, spending, updateSpending } = useBudget();
  const [error, setError] = useState<string | null>(null);
  const purchases = usePurchases();
  const owner = useOwner();
  const status = useSyncStatus();
  /** Whatever is playing, so a sync halfway through doesn't start it over. */
  const [held, setHeld] = useState<{ story: WrappedStory; isSample: boolean } | null>(null);
  const own = useMemo(() => purchases && getWrapped(purchases), [purchases]);
  const sample = useMemo(() => getWrapped(createSampleYear())!, []);

  const readFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (file.size > MAX_BYTES) return setError("That file is too large to be tagged spending.");
      const result = readLens(await file.text());
      if ("error" in result) return setError(result.error);
      const { log } = describeWithFile(plan, spending, result.lens);
      const described = describePurchases(plan, log);
      if (!described || !getWrapped(described)) return setError(`That’s fewer than ${FEWEST_PURCHASES} purchases, too few for a story.`);
      setError(null);
      setHeld(null);
      updateSpending(log, "Tagged spending");
    },
    [plan, spending, updateSpending],
  );

  useEffect(() => {
    const handleDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const handleDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void readFile(event.dataTransfer.files[0]);
    };
    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("drop", handleDrop);
    return () => {
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("drop", handleDrop);
    };
  }, [readFile]);

  // Someone signed in never sees a made-up year first when their own is on its way
  if (!own && !held && owner && status === "checking") {
    return (
      <main className="grid h-dvh place-content-center bg-background">
        <p role="status" className="wrapped-late text-muted-foreground">Gathering your purchases</p>
      </main>
    );
  }
  const { story, isSample } = held ?? { story: own ?? sample, isSample: !own };
  return (
    <Player
      key={`${story.from}${story.total}`}
      story={story}
      isSample={isSample}
      soFar={purchases?.purchases.length ?? 0}
      error={error}
      onFile={readFile}
      onPlaying={(isPlaying) => setHeld(isPlaying ? { story, isSample } : null)}
    />
  );
}

interface PlayerProps {
  story: WrappedStory;
  isSample: boolean;
  /** How many purchases of their own there are, when that's too few for a story. */
  soFar: number;
  onPlaying: (isPlaying: boolean) => void;
  error: string | null;
  onFile: (file: File | undefined) => void;
}

function Player({ story, isSample, soFar, error, onFile, onPlaying }: PlayerProps) {
  const reduceMotion = useReducedMotion();
  const { designLanguage } = useDesignLanguage();
  const scenes = useMemo(() => getScenes(story), [story]);
  const [index, setIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [month, setMonth] = useState(story.fullestMonth);
  const [kind, setKind] = useState<number | null>(null);
  const [place, setPlace] = useState<number | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  /** The scene that's been looked around in. It stays until you move on. */
  const [touched, setTouched] = useState<Scene | null>(null);
  const [stage, setStage] = useState<Omit<Stage, "time"> | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const isPressed = useRef(false);

  const scene = scenes[index];
  const palette = getCategoryPalette(designLanguage);
  const colors = useMemo(
    () => story.purchases.map(({ kind }): Rgb => toRgb(palette[kind % palette.length])),
    [story, palette],
  );

  const goTo = useCallback(
    (next: number) => {
      if (next < 0 || next >= scenes.length) return;
      setIndex(next);
      onPlaying(next > 0);
      setTouched(null);
      setMonth(story.fullestMonth);
      setKind(null);
      setPlace(null);
      if (next === 0) {
        setGuess(null);
        setIsPaused(false);
      }
    },
    [scenes, story, onPlaying],
  );

  // Text takes the room it needs, and the squares get what's left
  useLayoutEffect(() => {
    const main = mainRef.current;
    const room = roomRef.current;
    if (!main || !room) return;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = room;
      const x = room.getBoundingClientRect().left - main.getBoundingClientRect().left;
      const y = room.getBoundingClientRect().top - main.getBoundingClientRect().top;
      const screen = { width: main.clientWidth, height: main.clientHeight };
      setStage((last) =>
        last && last.area.x === x && last.area.y === y && last.area.width === width && last.area.height === height &&
        last.screen.width === screen.width && last.screen.height === screen.height
          ? last
          : { area: { x, y, width, height }, screen },
      );
    };
    measure();
    const resizing = new ResizeObserver(measure);
    resizing.observe(main);
    resizing.observe(room);
    return () => resizing.disconnect();
    // Told or not, the guess has its own arrangement
  }, [index, guess]);

  const isNarrow = (stage?.area.width ?? 0) < 640;
  const isTold = guess !== null;
  const layout = useMemo((): Layout | null => {
    if (!stage) return null;
    const still = { ...stage, time: 0 };
    const shortName = (key: string) => getMonthName(key, isNarrow ? "narrow" : "short");
    switch (scene) {
      case "opening":
        return arrangeOpening(story, still);
      case "cash":
        return arrangeCash(story, still);
      case "months":
        return arrangeMonths(story, still, month, shortName);
      case "kinds":
        return arrangeKinds(story, still, kind);
      case "guess":
        return arrangeGuess(story, still, isTold);
      case "favourite":
        return arrangeFavourite(story, still, (key) => getMonthName(key, "short"));
      case "places":
        return arrangePlaces(story, still, place);
      case "big":
        return arrangeBig(story, still);
      case "you":
        return arrangeYou(story, still);
    }
  }, [scene, story, stage, isNarrow, month, kind, isTold, place]);
  const live = useMemo(
    () => (scene === "opening" && stage ? (time: number) => arrangeOpening(story, { ...stage, time }).marks : undefined),
    [scene, stage, story],
  );

  const lasts = LASTS[scene];
  const isPlaying = !isPaused && !reduceMotion && lasts !== undefined && touched !== scene;
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    if (!isPlaying || lasts === undefined) {
      bar.style.transform = "scaleX(1)";
      return;
    }
    let frame = 0;
    let passed = 0;
    let last = performance.now();
    const tick = (time: number) => {
      // A hidden page stops asking for frames, and that time doesn't count
      passed += Math.min(100, time - last) / 1000;
      last = time;
      bar.style.transform = `scaleX(${Math.min(1, passed / lasts)})`;
      if (passed >= lasts) goTo(index + 1);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [goTo, index, isPlaying, lasts]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const isOnControl = event.target instanceof HTMLElement && event.target.closest("button, a, input");
      if (event.key === "ArrowRight") goTo(index + 1);
      else if (event.key === "ArrowLeft") goTo(index - 1);
      else if (event.key === " " && !isOnControl) {
        if (index === 0) goTo(1);
        else setIsPaused((paused) => !paused);
      } else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [goTo, index]);

  const look = (chosen: number | null) => {
    if (scene === "months" && chosen !== null) setMonth(chosen);
    else if (scene === "kinds") setKind(chosen);
    else if (scene === "places") setPlace(chosen);
    if (chosen !== null) setTouched(scene);
  };
  const probe = (event: React.PointerEvent) => {
    const box = mainRef.current!.getBoundingClientRect();
    return layout?.probe?.(event.clientX - box.left, event.clientY - box.top) ?? null;
  };
  /** What the arrow keys go through, for scenes you can look around in. */
  const choices =
    scene === "months"
      ? { label: "Month", value: month, count: story.months.length, text: getMonthName(story.months[month].key) }
      : scene === "places"
        ? { label: "Place", value: place ?? 0, count: story.placeCount, text: story.places[place ?? 0].name }
        : null;

  const flood = scene === "big" ? toHex(colors[story.big!]) : null;
  // As tall as wide, so on a large screen they do better beside the words than under them
  const isRound = scene === "opening" || scene === "places" || scene === "you" || (scene === "guess" && !isTold);
  const isLast = index === scenes.length - 1;

  return (
    <main
      ref={mainRef}
      data-scene={scene}
      style={flood ? { color: getTextColor(flood) } : undefined}
      className="relative flex h-dvh flex-col overflow-clip bg-background text-foreground transition-colors duration-300"
    >
      <WrappedField
        layout={layout}
        live={live}
        isQuick={touched === scene}
        colors={colors}
        bandColor={palette[2]}
        onTop={story.big}
        className="absolute inset-0 size-full bg-background text-foreground"
      />
      {/* The whole screen is the button, as in any story. The labelled ones do the same */}
      <div
        aria-hidden="true"
        className="absolute inset-0 touch-none select-none"
        onPointerDown={(event) => {
          isPressed.current = true;
          const chosen = probe(event);
          if (chosen !== null) look(chosen);
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" || isPressed.current) {
            const chosen = probe(event);
            if (chosen !== null || touched === scene) look(chosen);
          }
        }}
        onPointerUp={(event) => {
          const wasPressed = isPressed.current;
          isPressed.current = false;
          if (!wasPressed || scene === "opening" || (scene === "guess" && !isTold) || probe(event) !== null) return;
          const box = event.currentTarget.getBoundingClientRect();
          goTo(event.clientX - box.left < box.width * 0.3 ? index - 1 : index + 1);
        }}
        onPointerCancel={() => (isPressed.current = false)}
      />

      <header className="pointer-events-none relative z-10 shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-10">
        <div
          role="progressbar"
          aria-label="Progress"
          aria-valuemin={1}
          aria-valuemax={scenes.length}
          aria-valuenow={index + 1}
          className={cn("flex gap-1 transition-opacity duration-300", index === 0 && "opacity-0")}
        >
          {scenes.slice(1).map((name, at) => (
            <span key={name} className="h-[3px] flex-1 overflow-hidden rounded-full bg-current/20">
              {at + 1 < index && <span className="block size-full bg-current" />}
              {at + 1 === index && <span ref={barRef} className="block size-full origin-left bg-current" />}
            </span>
          ))}
        </div>
        <div className="flex h-12 items-center justify-between">
          <span className="delight-serif-display text-lg font-semibold tracking-tight">Oversight</span>
          <div className="pointer-events-auto -mr-2.5 flex">
            {lasts !== undefined && !reduceMotion && (
              <RoundButton label={isPaused ? "Play" : "Pause"} onClick={() => setIsPaused(!isPaused)}>
                {isPaused ? <Play className="size-5" /> : <Pause className="size-5" />}
              </RoundButton>
            )}
            <Link
              href={getViewHref(readFrom())}
              aria-label="Close"
              title="Close"
              className="flex size-11 items-center justify-center rounded-full outline-none hover:bg-current/10 focus-visible:ring-2 focus-visible:ring-current"
            >
              <X className="size-5" />
            </Link>
          </div>
        </div>
      </header>

      <div
        className={cn(
          "pointer-events-none relative flex min-h-0 flex-1 flex-col gap-5 px-4 pt-3 sm:gap-8 sm:px-10 sm:pt-6 beside:flex-row beside:gap-6 beside:pt-1 squat:flex-row squat:gap-6 squat:pt-0",
          isRound && "lg:flex-row lg:gap-10 lg:pt-0",
        )}
      >
        <section
          key={scene}
          aria-live="polite"
          className={cn(
            "wrapped-in relative z-10 shrink-0 beside:w-[42%] beside:self-center squat:w-[42%] squat:self-center",
            isRound && "lg:w-[42%] lg:self-center",
          )}
        >
          <SceneText
            scene={scene}
            story={story}
            isSample={isSample}
            soFar={soFar}
            month={month}
            kind={kind}
            place={place}
            guess={guess}
            palette={palette}
            colors={colors}
            error={error}
            onFile={onFile}
            onPlay={() => goTo(1)}
            onKind={(chosen) => look(chosen === kind ? null : chosen)}
            onGuess={setGuess}
            onReplay={() => goTo(0)}
          />
        </section>
        <div
          ref={roomRef}
          className="min-h-0 min-w-0 flex-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          {...(choices && {
            role: "slider",
            tabIndex: 0,
            "aria-label": choices.label,
            "aria-valuemin": 0,
            "aria-valuemax": choices.count - 1,
            "aria-valuenow": choices.value,
            "aria-valuetext": choices.text,
            onKeyDown: (event: React.KeyboardEvent) => {
              const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
              if (step === 0) return;
              event.preventDefault();
              look(Math.min(choices.count - 1, Math.max(0, choices.value + step)));
            },
          })}
        />
      </div>

      {stage && <SceneMarks key={`${scene}${isTold}`} scene={scene} story={story} layout={layout} stage={stage} month={month} />}

      <footer
        className={cn(
          "pointer-events-none relative z-10 flex h-20 shrink-0 items-center justify-between px-4 pb-[env(safe-area-inset-bottom)] transition-opacity sm:px-10 beside:h-14 squat:h-12",
          index === 0 && "invisible opacity-0",
        )}
      >
        <RoundButton label="Back" onClick={() => goTo(index - 1)} className="pointer-events-auto -ml-2.5">
          <ArrowLeft className="size-5" />
        </RoundButton>
        {!isLast && (
          <RoundButton
            label="Next"
            onClick={() => goTo(index + 1)}
            className="pointer-events-auto -mr-2.5"
          >
            <ArrowRight className="size-5" />
          </RoundButton>
        )}
      </footer>
    </main>
  );
}

const toHex = (rgb: Rgb) => `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

/** Near-black or white, whichever reads better on a colour. */
function getTextColor(hex: string): string {
  const [red, green, blue] = toRgb(hex).map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return 1.05 / (light + 0.05) > (light + 0.05) / 0.053 ? "#ffffff" : "#0b0c0d";
}

function RoundButton({ label, onClick, className, children }: { label: string; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn("flex size-11 items-center justify-center rounded-full outline-none hover:bg-current/10 focus-visible:ring-2 focus-visible:ring-current", className)}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// What's written over the squares
// ---------------------------------------------------------------------------

function SceneMarks({ scene, story, layout, stage, month }: {
  scene: Scene;
  story: WrappedStory;
  layout: Layout | null;
  stage: Omit<Stage, "time">;
  month: number;
}) {
  const { area, screen } = stage;
  if (scene === "you" && story.isCalendarYear) {
    const size = Math.min(area.width, area.height);
    return (
      <p
        className="wrapped-late pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 font-semibold tracking-tight"
        style={{ left: area.x + area.width / 2, top: area.y + area.height / 2, fontSize: size * 0.15 }}
      >
        {story.title}
      </p>
    );
  }
  if (scene === "big") {
    const side = Math.max(3, getUsualSide(story, screen));
    return (
      <div className="wrapped-late pointer-events-none absolute" style={getUsualPlace(area)}>
        <div className="flex items-end gap-4">
          <div className="shrink-0 bg-current" style={{ width: side, height: side }} />
          <p className="max-w-56 text-sm sm:text-base">Your usual purchase, {formatMoney(story.typical)}, at the same scale</p>
        </div>
      </div>
    );
  }
  return layout?.labels?.map(({ id, x, y, text }) => (
    <p
      key={id}
      aria-hidden="true"
      style={{ left: x, top: y }}
      className={cn(
        "wrapped-late pointer-events-none absolute text-xs sm:text-sm",
        scene === "favourite" ? "text-muted-foreground" : "-translate-x-1/2 text-center",
        scene === "months" && (id === month ? "font-semibold" : "text-muted-foreground"),
      )}
    >
      {scene === "guess" ? (
        <>
          <span className="block text-2xl font-semibold tabular-nums leading-7 sm:text-3xl sm:leading-8">{story.places[id].visits}</span>
          <span className="block w-[28vw] truncate text-muted-foreground beside:w-[16vw] squat:w-[16vw]">{text}</span>
        </>
      ) : (
        text
      )}
    </p>
  ));
}

const getUsualPlace = (area: Area) => ({ left: area.x, bottom: `calc(100% - ${area.y + area.height}px)` });

const HEADING = "text-balance font-semibold tracking-tight text-[clamp(2.25rem,min(9.5vw,10svh),5.5rem)] leading-[1.02] beside:text-[clamp(2rem,5vw,3.75rem)] squat:text-[clamp(1.5rem,4vw,2.5rem)]";
const FIGURE = "display-number block font-semibold text-[clamp(3.25rem,min(16vw,16svh),9rem)] beside:text-[clamp(2.5rem,7vw,5rem)] squat:text-[clamp(2rem,6vw,3.5rem)] [--number-flow-mask-height:0.1em]";
const LINE = "mt-3 max-w-[34ch] text-balance text-base sm:mt-4 sm:text-xl beside:mt-2 beside:text-base squat:mt-1 squat:text-sm";

interface SceneTextProps {
  scene: Scene;
  story: WrappedStory;
  isSample: boolean;
  soFar: number;
  month: number;
  kind: number | null;
  place: number | null;
  guess: number | null;
  palette: string[];
  colors: Rgb[];
  error: string | null;
  onFile: (file: File | undefined) => void;
  onPlay: () => void;
  onKind: (kind: number) => void;
  onGuess: (place: number) => void;
  onReplay: () => void;
}

const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count.toLocaleString("en-US")} times`);
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
/** The figure for a share that rounds away to nothing or everything would be wrong. */
const share = (part: number, whole: number) => {
  const percent = Math.round((part / whole) * 100);
  return percent === 0 ? "under 1%" : `${percent}%`;
};

function SceneText(props: SceneTextProps) {
  const { scene, story, month, kind, place, guess, palette, onKind, onGuess } = props;
  const { purchases, places, kinds, months, favourite } = story;
  const muted = cn(LINE, "text-muted-foreground");

  switch (scene) {
    case "opening":
      return <Opening {...props} />;

    case "cash": {
      const cash = getCash(story.total);
      return (
        <>
          <p className="text-base text-muted-foreground sm:text-xl">
            {story.isCalendarYear ? `In ${story.title} you spent` : `In your ${story.title} you spent`}
          </p>
          <h1><CountUp value={story.total} className={FIGURE} /></h1>
          <p className={muted}>
            That’s {cash.count.toLocaleString("en-US")} {cash.name}. Laid end to end, they’d run {cash.metres.toLocaleString("en-US")} metres.
          </p>
        </>
      );
    }

    case "months": {
      const { key, total, count, standout } = months[month];
      return (
        <>
          <h1 className={HEADING}>
            {month === story.fullestMonth ? `${getMonthName(key)} was the big one` : getMonthName(key)}
          </h1>
          <p className={cn(muted, "tabular-nums")}>
            <Money whole value={total} className="font-medium text-foreground" /> across {plural(count, "purchase")}.
            {standout !== null && ` ${kinds[standout].label} stood out.`}
          </p>
        </>
      );
    }

    case "kinds": {
      const shown = kinds.slice(0, kinds.length > 9 ? 8 : 9);
      const chosen = kind ?? 0;
      return (
        <>
          <h1 className={HEADING}>{kind === null ? `${kinds[0].label} took the most room` : kinds[kind].label}</h1>
          <p className={cn(muted, "tabular-nums")}>
            <Money whole value={kinds[chosen].total} className="font-medium text-foreground" />, {share(kinds[chosen].total, story.total)} of everything.
          </p>
          <ul className="pointer-events-auto -mx-2 mt-2 flex flex-wrap sm:mt-4 beside:mt-1 squat:hidden">
            {shown.map(({ label }, at) => (
              <li key={label}>
                <button
                  type="button"
                  aria-pressed={kind === at}
                  onClick={() => onKind(at)}
                  className={cn(
                    "flex min-h-9 items-center gap-2 rounded-md px-2 text-sm outline-none transition-opacity hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 sm:text-base",
                    kind !== null && kind !== at && "opacity-50",
                  )}
                >
                  <span className="size-2.5" style={{ background: palette[at % palette.length] }} />
                  {label}
                </button>
              </li>
            ))}
            {kinds.length > shown.length && (
              <li className="flex min-h-9 items-center px-2 text-sm text-muted-foreground pointer-coarse:min-h-11">
                and {kinds.length - shown.length} more
              </li>
            )}
          </ul>
        </>
      );
    }

    case "guess": {
      if (guess === null) {
        return (
          <>
            <h1 className={HEADING}>Where did you go most?</h1>
            <div className="pointer-events-auto mt-6 flex max-w-xl flex-col gap-2 sm:mt-10 beside:mt-4 squat:mt-2">
              {story.guesses.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => onGuess(option)}
                  className="min-h-14 truncate rounded-xl border border-border bg-background/80 px-5 text-left text-lg font-medium outline-none transition-colors hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring sm:min-h-16 sm:text-2xl beside:min-h-12 beside:text-lg squat:min-h-11 squat:text-base"
                >
                  {places[option].name}
                </button>
              ))}
            </div>
          </>
        );
      }
      return (
        <div className="wrapped-in" key="told">
          <h1 className={HEADING}>{guess === 0 ? "You know yourself" : `It was ${places[0].name}`}</h1>
          <p className={muted}>
            {guess === 0
              ? `${places[0].name}, ${places[0].visits - places[1].visits} ahead of ${places[1].name}.`
              : `${places[guess].name} was a good guess.`}
          </p>
        </div>
      );
    }

    case "favourite": {
      const { name, visits, total } = places[favourite!.place];
      const { weekday, daysInARow } = favourite!;
      return (
        <>
          <h1 className={HEADING}>
            {visits} times at {name}
          </h1>
          <p className={muted}>
            {weekday !== null && `${getWeekdayName(weekday)}s most of all. `}
            {daysInARow >= 3 && `Once, ${daysInARow} days in a row. `}
            About {formatMoney(Math.round(total / visits))} each time.
          </p>
        </>
      );
    }

    case "places": {
      const chosen = place === null ? null : places[place];
      return (
        <>
          <h1 className={cn(HEADING, "truncate pb-1")}>{chosen ? chosen.name : `${story.placeCount.toLocaleString("en-US")} places`}</h1>
          <p className={cn(muted, "tabular-nums")}>
            {chosen
              ? `${times(chosen.visits).replace(/^./, (first) => first.toUpperCase())}, ${formatWholeMoney(chosen.total)} in all.`
              : `${story.placesOnce.toLocaleString("en-US")} of them just once. Touch a bubble to see where.`}
          </p>
        </>
      );
    }

    case "big": {
      const { amount, date, place: at } = purchases[story.big!];
      const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
      return (
        <div className="wrapped-late">
          <p className="text-base sm:text-xl">Your biggest moment, {day}</p>
          <h1 className={cn(HEADING, "mt-2")}>{places[at].name}</h1>
          <p className={cn(FIGURE, "mt-2 text-[clamp(2.25rem,min(9.5vw,10svh),5.5rem)] leading-none")}>{formatWholeMoney(amount)}</p>
        </div>
      );
    }

    case "you":
      return <You {...props} />;
  }
}

/** Rolls up from nothing once it's on screen. */
function CountUp({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <Money whole value={shown} className={className} />;
}

function Opening({ story, isSample, soFar, error, onPlay, onFile }: SceneTextProps) {
  const owner = useOwner();
  const status = useSyncStatus();
  const canSignIn = HAS_BACKEND && !owner;
  const isUnreachable = owner !== null && status === "offline";
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <h1 className={HEADING}>Your {story.title}</h1>
      <p className={cn(LINE, "text-muted-foreground")}>
        {plural(story.purchases.length, "purchase")}, and every square is one of them.
      </p>
      <div className="pointer-events-auto mt-5 flex flex-wrap items-center gap-2 sm:mt-7 beside:mt-4 squat:mt-2">
        <Button className="h-12 rounded-full px-7 text-base" onClick={onPlay}>
          Play <ArrowRight />
        </Button>
        {isSample && !isUnreachable && (
          <Button asChild variant="ghost" className="h-12 rounded-full px-4">
            {canSignIn ? (
              <Link href="/sign-in?next=/wrapped">Sign in for your own</Link>
            ) : (
              <Link href="/?view=transactions">{soFar > 0 ? "Add purchases" : "Use my own"}</Link>
            )}
          </Button>
        )}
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
      </div>
      {isSample && (
        <p className="pointer-events-auto mt-3 max-w-[44ch] text-xs text-muted-foreground sm:text-sm squat:mt-1">
          {isUnreachable
            ? "Your purchases can’t be reached right now, so this year is made up."
            : soFar > 0
              ? `This one is made up. You have ${plural(soFar, "purchase")} so far, and yours starts at ${FEWEST_PURCHASES}.`
              : "This one is made up. Yours starts once your purchases are in."}{" "}
          <button
            type="button"
            className="underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => inputRef.current?.click()}
          >
            Open a tagged file
          </button>
        </p>
      )}
      <p role="alert" className="mt-2 text-sm text-negative empty:hidden">
        {error}
      </p>
    </>
  );
}

function You({ story, colors, onReplay }: SceneTextProps) {
  const [showAmounts, setShowAmounts] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const boxRef = useRef<HTMLDivElement>(null);
  const { name, because } = story.you;
  const title = `${/^[AEIOU]/.test(name) ? "An" : "A"} ${name}`;

  const save = async () => {
    setState("busy");
    try {
      const main = boxRef.current!.closest("main")!;
      const { color, backgroundColor } = getComputedStyle(main);
      const blob = await drawPicture(story, { colors, ink: readRgb(color), paper: backgroundColor, name: title, showAmounts });
      const file = new File([blob], "my-year.png", { type: "image/png" });
      // A phone's own sheet can save it to Photos or send it on. A computer just wants the file
      if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch((error: unknown) => {
          if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
        });
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      }
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  return (
    <div ref={boxRef}>
      <p className="text-base text-muted-foreground sm:text-xl">Every day of your year, and you were</p>
      <h1 className={cn(HEADING, "mt-1")}>{title}</h1>
      <p className={cn(LINE, "text-muted-foreground")}>{because}</p>
      <div className="pointer-events-auto mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 sm:mt-6 beside:mt-3 squat:mt-1">
        <Button className="h-11 rounded-full px-5" onClick={save} disabled={state === "busy"}>
          <Download /> Save the picture
        </Button>
        <Button variant="ghost" className="h-11 rounded-full px-4" onClick={onReplay}>
          <RotateCcw /> Again
        </Button>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 px-2 text-sm text-muted-foreground">
          <input type="checkbox" className="size-4 accent-current" checked={showAmounts} onChange={(event) => setShowAmounts(event.target.checked)} />
          Show what I spent on it
        </label>
      </div>
      <p role="alert" className="text-sm text-negative empty:hidden">
        {state === "failed" && "The picture couldn’t be made. Try again."}
      </p>
    </div>
  );
}

/** Whatever the theme's notation, as a canvas would paint it. */
function readRgb(color: string): Rgb {
  const context = document.createElement("canvas").getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue];
}
