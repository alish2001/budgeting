"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, ChevronsUpDown, Maximize2, Minimize2, Minus, SquarePen } from "lucide-react";
import { Composer } from "@/components/assistant/composer";
import { Conversation } from "@/components/assistant/conversation";
import { Eye, type Mood } from "@/components/assistant/eye";
import { Spotlight } from "@/components/assistant/spotlight";
import { changeSettings, useAssistantSettings } from "@/lib/assistant/settings";
import { setCovered, useStage } from "@/lib/assistant/stage";
import { useAssistant } from "@/lib/assistant/use-assistant";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { useVisibleArea } from "@/lib/use-visible-area";
import { cn } from "@/lib/utils";

const O_SIZE = 52;
const MARGIN = 12;
const SMALLEST = { width: 320, height: 320 };
/** Narrower than this, the chat is a sheet along the bottom. */
const PHONE = 640;

export const OPEN_ASSISTANT = "oversight:assistant";

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most));

function useWindowSize() {
  const size = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => `${window.innerWidth},${window.innerHeight}`,
    () => "1280,800",
  );
  const [width, height] = size.split(",").map(Number);
  return { width, height };
}

/** Follows the pointer from where it went down. `onMove` gets how far it has gone. */
function startDrag(event: React.PointerEvent, onMove: (x: number, y: number) => void, onEnd?: (hasMoved: boolean) => void) {
  if (event.button !== 0) return;
  const { clientX, clientY, pointerId } = event;
  let hasMoved = false;
  const handleMove = (move: PointerEvent) => {
    if (move.pointerId !== pointerId) return;
    const x = move.clientX - clientX;
    const y = move.clientY - clientY;
    if (!hasMoved && Math.hypot(x, y) < 6) return;
    hasMoved = true;
    onMove(x, y);
  };
  const handleEnd = (end: PointerEvent) => {
    if (end.pointerId !== pointerId) return;
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleEnd);
    window.removeEventListener("pointercancel", handleEnd);
    onEnd?.(hasMoved);
  };
  window.addEventListener("pointermove", handleMove);
  window.addEventListener("pointerup", handleEnd);
  window.addEventListener("pointercancel", handleEnd);
}

function IconButton({ label, className, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn("flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11 [&_svg]:size-4", className)}
      {...props}
    />
  );
}

/** The floating O, and the chat it opens into. */
export function Assistant({ models }: { models: { id: string; name: string }[] }) {
  const assistant = useAssistant();
  const { messages, isBusy, isWorking, asked, startOver } = assistant;
  const { state, spending } = useBudget();
  const settings = useAssistantSettings();
  const size = useWindowSize();
  const visible = useVisibleArea();
  const reduceMotion = useReducedMotion();
  const isInLab = useStage("lab") !== null;
  const [isOpen, setIsOpen] = useState(false);
  const [isLarge, setIsLarge] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [draft, setDraft] = useState<Partial<typeof settings> | null>(null);
  const hasDragged = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  const isPhone = size.width < PHONE;
  const placed = { ...settings, ...draft };
  // Kept on screen, whatever window it was put in
  const right = clamp(placed.right, MARGIN, size.width - O_SIZE - MARGIN);
  const top = clamp(placed.top, MARGIN, size.height - O_SIZE - MARGIN);
  const left = size.width - right - O_SIZE;

  // The chat opens towards the middle of the window, and stays on that side while it's dragged
  const [corner, setCorner] = useState({ isRight: true, isTop: true });
  const width = clamp(placed.width, SMALLEST.width, size.width - MARGIN * 2);
  const height = clamp(placed.height, Math.min(SMALLEST.height, size.height - MARGIN * 2), size.height - MARGIN * 2);
  const panel = isLarge
    ? { x: MARGIN, y: MARGIN, width: size.width - MARGIN * 2, height: size.height - MARGIN * 2 }
    : {
        x: clamp(corner.isRight ? left + O_SIZE - width : left, MARGIN, size.width - width - MARGIN),
        y: clamp(corner.isTop ? top : top + O_SIZE - height, MARGIN, size.height - height - MARGIN),
        width,
        height,
      };

  const mood: Mood = asked ? "asking" : isWorking ? "working" : isBusy ? "thinking" : isListening ? "listening" : "idle";
  // While something happens on the page, just a note in the corner
  const isBrief = assistant.isFolded && !isLarge;

  const open = () => {
    setCorner({ isRight: left + O_SIZE / 2 > size.width / 2, isTop: top + O_SIZE / 2 < size.height / 2 });
    setIsOpen(true);
  };
  const close = () => {
    setIsOpen(false);
    setIsLarge(false);
    setIsListening(false);
    requestAnimationFrame(() => buttonRef.current?.focus({ preventScroll: true }));
  };

  const toggle = useEffectEvent(() => (isOpen ? close() : open()));
  useEffect(() => {
    const handleOpen = () => toggle();
    window.addEventListener(OPEN_ASSISTANT, handleOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT, handleOpen);
  }, []);

  // Pages scroll what's being changed above the sheet
  useEffect(() => {
    if (!isOpen || !isPhone || isLarge) {
      setCovered(0);
      return;
    }
    const element = panelRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setCovered(element.offsetHeight));
    observer.observe(element);
    return () => {
      observer.disconnect();
      setCovered(0);
    };
  }, [isOpen, isPhone, isLarge]);

  const finishMove = () => {
    setDraft((moved) => {
      if (moved) queueMicrotask(() => changeSettings(moved));
      return null;
    });
  };
  const move = (event: React.PointerEvent, onEnd?: (hasMoved: boolean) => void) =>
    startDrag(
      event,
      (x, y) => setDraft({
        right: clamp(right - x, MARGIN, size.width - O_SIZE - MARGIN),
        top: clamp(top + y, MARGIN, size.height - O_SIZE - MARGIN),
      }),
      (hasMoved) => {
        finishMove();
        onEnd?.(hasMoved);
      },
    );
  const resize = (event: React.PointerEvent) => {
    event.preventDefault();
    startDrag(
      event,
      (x, y) => setDraft({
        width: clamp(width + (corner.isRight ? -x : x), SMALLEST.width, size.width - MARGIN * 2),
        height: clamp(height + (corner.isTop ? y : -y), SMALLEST.height, size.height - MARGIN * 2),
      }),
      finishMove,
    );
  };

  const hasPlan = hasPlanData(state);
  const { transactions } = spending;
  const ideas = useMemo(() => {
    const waiting = transactions.some(({ target }) => target === undefined);
    return [
      hasPlan ? "Can I buy a kayak for $2,400?" : "I make $5,200 a month and pay $1,800 rent",
      ...(waiting ? ["Sort the purchases that are waiting"] : []),
      transactions.length > 0 ? "How much did I spend on coffee?" : "Add condo 520k, TFSA 34k and car 18k to my assets",
      ...(hasPlan ? ["Where will I be in 10 years?"] : []),
    ].slice(0, 4);
  }, [hasPlan, transactions]);

  const layer = isInLab ? "z-[80]" : "z-[45]";
  const pop = reduceMotion ? { duration: 0.12 } : ({ type: "spring", stiffness: 420, damping: 34 } as const);

  return (
    <>
      <Spotlight />
      <AnimatePresence>
        {!isOpen && (
          <div key="o" className={cn("fixed left-0 top-0", layer)} style={{ transform: `translate(${left}px, ${top}px)` }}>
            <motion.button
              ref={buttonRef}
              type="button"
              aria-label={asked ? "Assistant, waiting for your answer" : "Open the assistant"}
              title="Assistant (A)"
              initial={{ scale: reduceMotion ? 1 : 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: reduceMotion ? 1 : 0.6, opacity: 0, transition: { duration: 0.12 } }}
              transition={reduceMotion ? pop : { type: "spring", stiffness: 380, damping: 20 }}
              whileHover={reduceMotion ? undefined : { scale: 1.07 }}
              whileTap={reduceMotion ? undefined : { scale: 0.94 }}
              onPointerDown={(event) => {
                hasDragged.current = false;
                move(event, (hasMoved) => {
                  hasDragged.current = hasMoved;
                });
              }}
              onClick={() => !hasDragged.current && open()}
              className="relative flex touch-none items-center justify-center rounded-full bg-card shadow-[0_6px_24px_-6px_rgb(0_0_0/0.35),0_0_0_1px_var(--border)] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              style={{ width: O_SIZE, height: O_SIZE }}
            >
              <Eye mood={mood} className="size-9" />
              {asked && <span className="absolute right-0 top-0 size-3 rounded-full border-2 border-card bg-negative" />}
            </motion.button>
          </div>
        )}
        {isOpen && (
          <div
            key="chat"
            className={cn("fixed", layer, isPhone ? "inset-x-0 bottom-0" : "left-0 top-0")}
            style={isPhone ? { bottom: visible?.below ?? 0 } : { transform: `translate(${panel.x}px, ${panel.y}px)` }}
          >
            <motion.section
              ref={panelRef}
              aria-label="Assistant"
              initial={isPhone ? { y: reduceMotion ? 0 : 60, opacity: 0 } : { scale: reduceMotion ? 1 : 0.86, opacity: 0 }}
              animate={{ y: 0, scale: 1, opacity: 1 }}
              exit={isPhone ? { y: reduceMotion ? 0 : 60, opacity: 0, transition: { duration: 0.14 } } : { scale: reduceMotion ? 1 : 0.92, opacity: 0, transition: { duration: 0.12 } }}
              transition={pop}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                event.stopPropagation();
                close();
              }}
              className={cn(
                "relative flex flex-col overflow-hidden border border-border bg-popover/95 text-popover-foreground shadow-2xl backdrop-blur-xl",
                isPhone ? "rounded-t-3xl border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]" : "rounded-2xl",
              )}
              style={
                isPhone
                  ? isBrief
                    ? { maxHeight: visible ? visible.height - 8 : "44dvh" }
                    : { height: visible ? Math.min(visible.height - 8, 520) : isLarge ? "92dvh" : "52dvh" }
                  : { width: panel.width, ...(isBrief ? { maxHeight: Math.min(340, panel.height) } : { height: panel.height }), transformOrigin: `${corner.isTop ? "top" : "bottom"} ${corner.isRight ? "right" : "left"}` }
              }
            >
              <header
                onPointerDown={isPhone || isLarge ? undefined : (event) => move(event)}
                className={cn("flex shrink-0 select-none items-center gap-2.5 py-2 pl-3.5 pr-2", !isPhone && !isLarge && "cursor-grab touch-none active:cursor-grabbing")}
              >
                <Eye mood={mood} className="size-7" />
                <h2 className="delight-serif-display min-w-0 flex-1 truncate text-base font-semibold tracking-tight">
                  {asked ? "Is this right?" : isWorking ? "On it" : isBusy ? "Thinking" : "Assistant"}
                </h2>
                {messages.length > 0 && !isBrief && <IconButton label="New conversation" onClick={startOver}><SquarePen /></IconButton>}
                {isBrief ? (
                  <IconButton label="Show the conversation" onClick={assistant.unfold}><ChevronsUpDown /></IconButton>
                ) : (
                  <IconButton label={isLarge ? "Make smaller" : "Make larger"} onClick={() => setIsLarge(!isLarge)}>
                    {isLarge ? <Minimize2 /> : <Maximize2 />}
                  </IconButton>
                )}
                <IconButton label="Close" onClick={close}>{isPhone ? <ChevronDown /> : <Minus />}</IconButton>
              </header>
              <Conversation assistant={assistant} ideas={ideas} isBrief={isBrief} />
              <Composer assistant={assistant} models={models} isFocused={!isPhone} isBrief={isBrief} onListening={setIsListening} />
              {!isPhone && !isLarge && !isBrief && (
                <div
                  aria-hidden="true"
                  onPointerDown={resize}
                  className={cn(
                    "absolute size-5 touch-none",
                    corner.isTop ? "bottom-0" : "top-0",
                    corner.isRight ? "left-0" : "right-0",
                    corner.isTop === corner.isRight ? "cursor-nesw-resize" : "cursor-nwse-resize",
                  )}
                />
              )}
            </motion.section>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
