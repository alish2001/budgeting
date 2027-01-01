"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, ChevronsUpDown, Maximize2, Minimize2, Minus, SquarePen } from "lucide-react";
import { useAttachments } from "@/components/assistant/attachments";
import { Composer, type ModelOption } from "@/components/assistant/composer";
import { Conversation } from "@/components/assistant/conversation";
import { AssistantEye, type EyeMood } from "@/components/assistant/assistant-eye";
import { Flyer } from "@/components/assistant/flyer";
import { Spotlight } from "@/components/assistant/spotlight";
import { useLook } from "@/components/assistant/use-look";
import { Talking } from "@/components/assistant/talking";
import { changeSettings, useAssistantSettings } from "@/lib/assistant/settings";
import { setCovered, useStage } from "@/lib/assistant/stage";
import { useAssistant } from "@/lib/assistant/use-assistant";
import { useLoudness } from "@/lib/assistant/hearing";
import { useVoice } from "@/lib/assistant/use-voice";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { useVisibleArea } from "@/lib/use-visible-area";
import { cn } from "@/lib/utils";

/** The round button. Bigger for a thumb. */
const O_SIZE = 56;
const PHONE_O_SIZE = 64;
const MARGIN = 12;
/** From the corner, for the note that's left of the chat while something happens. */
const NOTE_MARGIN = 20;
const SMALLEST = { width: 320, height: 320 };
/** Narrower than this, the chat is a sheet along the bottom. */
const PHONE = 640;
/** Narrower than this, the navigation is along the bottom, and the O sits just above it. */
const HAS_NAV = 768;
/** The navigation and the gap above it, without the safe area. */
const NAV_HEIGHT = 80;

/** What the voice opens with: some of what it can do, so nobody has to guess. */
const VOICE_GREETING = "Hi. You can ask me things like what you spent the most on this year, or whether this is a normal month. Or I can group your purchases into categories. What would you like?";
const VOICE_GREETING_EMPTY = "Hi. Tell me what you make and what your rent is, and I’ll start your plan. Or ask me whether you can buy something. What would you like?";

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
export function Assistant({ models, canHear, canTalk }: { models: ModelOption[]; canHear: boolean; canTalk: boolean }) {
  const assistant = useAssistant();
  const attachments = useAttachments();
  const [isDraggedOver, setIsDraggedOver] = useState(false);
  const { messages, isBusy, isWorking, asked, startOver } = assistant;
  const { state, spending } = useBudget();
  const { transactions } = spending;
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
  const hasNav = size.width < HAS_NAV;
  const oSize = hasNav ? PHONE_O_SIZE : O_SIZE;
  const placed = { ...settings, ...draft };
  // Kept on screen, whatever window it was put in
  const mostRight = size.width - oSize - MARGIN;
  const mostUp = Math.max(0, size.height - NAV_HEIGHT - oSize - 72);
  const up = clamp(placed.phoneUp, 0, mostUp);
  const right = clamp(hasNav ? placed.phoneRight : placed.right, MARGIN, mostRight);
  const top = hasNav ? size.height - NAV_HEIGHT - up - oSize : clamp(placed.top, MARGIN, size.height - oSize - MARGIN);
  const left = size.width - right - oSize;

  // The chat opens towards the middle of the window, and stays on that side while it's dragged
  const [corner, setCorner] = useState({ isRight: true, isTop: true });
  const width = clamp(placed.width, SMALLEST.width, size.width - MARGIN * 2);
  const height = clamp(placed.height, Math.min(SMALLEST.height, size.height - MARGIN * 2), size.height - MARGIN * 2);
  const panel = isLarge
    ? { x: MARGIN, y: MARGIN, width: size.width - MARGIN * 2, height: size.height - MARGIN * 2 }
    : {
        x: clamp(corner.isRight ? left + oSize - width : left, MARGIN, size.width - width - MARGIN),
        y: clamp(corner.isTop ? top : top + oSize - height, MARGIN, size.height - height - MARGIN),
        width,
        height,
      };

  const voice = useVoice(assistant, transactions.length > 0 ? VOICE_GREETING : VOICE_GREETING_EMPTY);
  const { talk } = voice;
  const look = useLook();
  const level = useLoudness();
  const mood: EyeMood = asked ? "asking" : isWorking ? "working" : isBusy ? "thinking" : talk || isListening ? "listening" : "resting";
  // While something happens on the page, just a note in the corner
  const isBrief = assistant.isFolded && !isLarge;

  // Placed from the bottom right, so a note grows up from the corner instead of off the page
  const place = isBrief
    ? { x: corner.isRight ? -NOTE_MARGIN : panel.width + NOTE_MARGIN - size.width, y: -NOTE_MARGIN }
    : { x: panel.x + panel.width - size.width, y: panel.y + panel.height - size.height };

  const open = () => {
    voice.end();
    setCorner({ isRight: left + oSize / 2 > size.width / 2, isTop: top + oSize / 2 < size.height / 2 });
    setIsOpen(true);
  };
  const close = () => {
    setIsOpen(false);
    setIsLarge(false);
    setIsListening(false);
    requestAnimationFrame(() => buttonRef.current?.focus({ preventScroll: true }));
  };

 /** The chat goes, the O listens from where it waits, and the page is all there is to see. */
  const startTalking = () => {
    setIsOpen(false);
    setIsLarge(false);
    setIsListening(false);
    voice.start();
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
      (x, y) => setDraft(hasNav
        ? { phoneRight: clamp(right - x, MARGIN, mostRight), phoneUp: clamp(up - y, 0, mostUp) }
        : { right: clamp(right - x, MARGIN, mostRight), top: clamp(top + y, MARGIN, size.height - oSize - MARGIN) }),
      (hasMoved) => {
        // Let go in the middle of a small screen, it slides to the nearest side
        if (hasNav) setDraft((moved) => moved && { ...moved, phoneRight: (moved.phoneRight ?? right) > mostRight / 2 ? mostRight : MARGIN });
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
  const ideas = useMemo(() => {
    const waiting = transactions.some(({ target }) => target === undefined);
    return [
      hasPlan ? "Can I buy a kayak for $2,400?" : "I make $5,200 a month and pay $1,800 rent",
      ...(waiting ? ["Group my purchases into categories that make sense"] : []),
      ...(transactions.length > 0 ? ["Is this a normal month?"] : []),
      transactions.length > 0 ? "Show me what I spend a month" : "Add condo 520k, TFSA 34k and car 18k to my assets",
      ...(hasPlan ? ["Where will I be in 10 years?"] : []),
    ].slice(0, 4);
  }, [hasPlan, transactions]);

  const phoneOrigin = `${right < size.width / 2 ? "88%" : "12%"} 100%`;
  const layer = isInLab ? "z-[80]" : "z-[45]";
  const pop = reduceMotion ? { duration: 0.12 } : ({ type: "spring", stiffness: 420, damping: 34 } as const);

  return (
    <>
      <Spotlight />
      <Flyer layer={isInLab ? "z-[85]" : "z-[50]"} />
      <AnimatePresence>
        {!isOpen && (
          <div
            key="o"
            className={cn("fixed", hasNav ? "bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4rem)] right-0" : "left-0 top-0", layer, !draft && "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none")}
            style={{ transform: hasNav ? `translate(${-right}px, ${-up}px)` : `translate(${left}px, ${top}px)` }}
          >
            <motion.button
              ref={buttonRef}
              type="button"
              aria-label={talk ? "Stop listening" : asked ? "Assistant, waiting for your answer" : "Open the assistant"}
              title={talk ? "Stop listening" : "Assistant (A)"}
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
              onClick={() => {
                if (hasDragged.current) return;
                if (talk) voice.end();
                else open();
              }}
              data-assistant-home
              className="relative flex touch-none items-center justify-center rounded-full shadow-[0_8px_26px_-8px_rgb(0_0_0/0.5)] outline-none before:absolute before:-inset-2 before:rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              style={{ width: oSize, height: oSize }}
            >
              <AssistantEye mood={mood} look={look} level={level} size={oSize} />
              {asked && <span className="absolute right-0 top-0 size-3 rounded-full border-2 border-card bg-negative" />}
            </motion.button>
            <AnimatePresence>
              {talk ? (
                <Talking key="talk" assistant={assistant} talk={talk} isLeftOfO={left + oSize / 2 > size.width / 2} isAboveO={hasNav || top > size.height / 2} onEnd={voice.end} />
              ) : voice.problem && (
                <motion.p key="problem" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className={cn("absolute inset-y-0 my-auto h-fit w-max max-w-[min(17rem,60vw)] rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-lg", left + oSize / 2 > size.width / 2 ? "right-full mr-3" : "left-full ml-3")}
                >
                  {voice.problem}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        )}
        {isOpen && (
          <div
            key="chat"
            className={cn("fixed", layer, isPhone ? "inset-x-0 bottom-0" : "bottom-0 right-0", !isPhone && !draft && "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none")}
            style={isPhone ? { bottom: visible?.below ?? 0 } : { transform: `translate(${place.x}px, ${place.y}px)` }}
          >
            <motion.section
              ref={panelRef}
              aria-label="Assistant"
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                setIsDraggedOver(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggedOver(false);
              }}
              onDrop={(event) => {
                setIsDraggedOver(false);
                if (event.dataTransfer.files.length === 0) return;
                event.preventDefault();
                attachments.add([...event.dataTransfer.files]);
              }}
              initial={isPhone ? { scale: reduceMotion ? 1 : 0.3, y: reduceMotion ? 0 : -40, opacity: 0 } : { scale: reduceMotion ? 1 : 0.86, opacity: 0 }}
              animate={{ y: 0, scale: 1, opacity: 1 }}
              exit={isPhone ? { scale: reduceMotion ? 1 : 0.3, y: reduceMotion ? 0 : -40, opacity: 0, transition: { duration: 0.16 } } : { scale: reduceMotion ? 1 : 0.92, opacity: 0, transition: { duration: 0.12 } }}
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
                    ? { maxHeight: visible ? visible.height - 8 : "44dvh", transformOrigin: phoneOrigin }
                    : { transformOrigin: phoneOrigin, height: visible ? Math.min(visible.height - 8, 520) : isLarge ? "92dvh" : "52dvh" }
                  : { width: panel.width, ...(isBrief ? { maxHeight: Math.min(340, panel.height) } : { height: panel.height }), transformOrigin: `${corner.isTop && !isBrief ? "top" : "bottom"} ${corner.isRight ? "right" : "left"}` }
              }
            >
              <header
                onPointerDown={isPhone || isLarge || isBrief ? undefined : (event) => move(event)}
                className={cn("flex shrink-0 select-none items-center gap-2.5 py-2 pl-3.5 pr-2", !isPhone && !isLarge && !isBrief && "cursor-grab touch-none active:cursor-grabbing")}
              >
                <span data-assistant-home className="shrink-0"><AssistantEye mood={mood} look={look} level={level} size={34} /></span>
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
              <Composer assistant={assistant} attachments={attachments} models={models} isFocused={!isPhone} isBrief={isBrief} onListening={setIsListening} canHear={canHear} onTalk={canTalk ? startTalking : undefined} />
              {isDraggedOver && (
                <p className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border border-dashed border-(--assistant) bg-popover/90 text-sm font-medium">Drop it here</p>
              )}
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
