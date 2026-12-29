"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Delete } from "lucide-react";
import { EASE_OUT } from "@/components/dashboard/lab-visuals";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

/** Roughly how wide a figure is, in its own font size. */
export function widthInEms(text: string): number {
  return [...text].reduce((sum, char) => sum + (/[.,]/.test(char) ? 0.27 : 0.61), 0.1);
}

const BASE_SIZE = 200;
const MAX_WHOLE_DIGITS = 8;

function toDisplay(text: string): string {
  const [whole, cents] = text.split(".");
  const grouped = (whole || "0").replace(/\B(?=(\d{3})+$)/g, ",");
  return cents === undefined ? grouped : `${grouped}.${cents}`;
}

function toText(typed: string): string {
  const [whole, ...rest] = typed.replace(/[^\d.]/g, "").split(".");
  const digits = whole.replace(/^0+(?=\d)/, "").slice(0, MAX_WHOLE_DIGITS);
  return rest.length > 0 ? `${digits || "0"}.${rest.join("").slice(0, 2)}` : digits;
}

/**
 * An amount as big as the space allows. A touch screen gets its own keypad, so
 * the system keyboard never pushes the figure around.
 */
export function BigAmount({
  label,
  value,
  color,
  onChange,
}: {
  label: string;
  value: number;
  color: string;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() => (value > 0 ? String(value) : ""));
  // A suggested amount is replaced by the first digit typed, not added to.
  const [isSuggested, setIsSuggested] = useState(value > 0);
  const [isTouch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });

  useEffect(() => {
    if (!stageRef.current) return;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setStage({ width: contentRect.width, height: contentRect.height }),
    );
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);

  const commit = (next: string) => {
    setIsSuggested(false);
    setText(next);
    onChange(Number(next) || 0);
  };
  const press = (key: string) => {
    if (key === "Backspace") commit(isSuggested ? "" : text.slice(0, -1));
    else commit(toText((isSuggested ? "" : text) + key));
  };

  const shown = toDisplay(text);
  const size = Math.min(stage.width / widthInEms(`$${shown}`), stage.height * 0.85, 300);
  const characters = [...shown];

  return (
    <>
      <div ref={stageRef} className="relative min-h-20 w-full flex-1 overflow-hidden">
        {stage.width > 0 && (
          <motion.div
            aria-hidden="true"
            className={cn(
              "display-number absolute left-1/2 top-1/2 flex whitespace-nowrap font-semibold",
              !text && "text-muted-foreground/40",
            )}
            style={{ fontSize: BASE_SIZE, x: "-50%", y: "-50%" }}
            initial={{ scale: size / BASE_SIZE }}
            animate={{ scale: size / BASE_SIZE }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
          >
            <span style={{ color }}>$</span>
            {characters.map((character, index) => (
              <motion.span
                key={character === "," ? `comma-${characters.length - index}` : index}
                initial={{ opacity: 0, y: "0.3em" }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
              >
                {character}
              </motion.span>
            ))}
            <span
              className="ml-[0.05em] h-[0.78em] w-[0.035em] shrink-0 animate-pulse self-center rounded-full motion-reduce:animate-none"
              style={{ background: color }}
            />
          </motion.div>
        )}
        <input
          autoFocus
          aria-label={label}
          value={shown === "0" && !text ? "" : shown}
          placeholder="0"
          autoComplete="off"
          enterKeyHint="next"
          inputMode={isTouch ? "none" : "decimal"}
          onChange={(event) => commit(toText(event.target.value))}
          onKeyDown={(event) => {
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (!/^[\d.]$/.test(event.key) && event.key !== "Backspace") return;
            event.preventDefault();
            press(event.key);
          }}
          className="absolute inset-0 size-full cursor-text text-base opacity-0 outline-none"
        />
      </div>
      {isTouch && (
        <div className="mx-auto grid w-full max-w-sm shrink-0 grid-cols-3 [@media(max-height:30rem)]:hidden">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "Backspace"].map((key) => (
            <button
              key={key}
              type="button"
              aria-label={key === "Backspace" ? "Delete" : key === "." ? "Decimal point" : key}
              // Leaves the figure focused
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => press(key)}
              className="flex h-[clamp(2.75rem,7.5dvh,4rem)] touch-manipulation select-none items-center justify-center rounded-2xl text-2xl font-medium outline-none transition-[background-color,transform] duration-100 active:scale-90 active:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {key === "Backspace" ? <Delete className="size-6" /> : key}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** A name in letters that shrink to keep fitting. */
export function BigText({
  label,
  value,
  placeholder,
  color,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  color: string;
  onChange: (value: string) => void;
}) {
  const length = Math.max(6, (value || placeholder).length);
  return (
    <input
      autoFocus
      aria-label={label}
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      autoCapitalize="sentences"
      enterKeyHint="next"
      maxLength={60}
      onChange={(event) => onChange(event.target.value)}
      className="w-full min-w-0 bg-transparent text-center font-semibold tracking-tight outline-none placeholder:text-muted-foreground/40"
      style={{
        caretColor: color,
        lineHeight: 1.25,
        fontSize: `clamp(1.75rem, ${(150 / length).toFixed(1)}vw, 7rem)`,
      }}
    />
  );
}

export function Dial({
  label,
  shown,
  value,
  min = 0,
  max,
  step,
  color,
  onChange,
}: {
  label: string;
  shown: string;
  value: number;
  min?: number;
  max: number;
  step: number;
  color: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-lg font-semibold tabular-nums">{shown}</span>
      </div>
      <Slider
        className="mt-1"
        value={[Math.min(value, max)]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => onChange(next)}
        aria-label={label}
        style={{ "--slider-color": color } as React.CSSProperties}
      />
    </div>
  );
}

export function Chips<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value?: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap justify-center gap-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="h-11 rounded-full border border-border bg-card px-4 text-sm font-medium outline-none transition-[background-color,color,transform] duration-150 hover:bg-muted active:scale-95 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-transparent aria-pressed:bg-foreground aria-pressed:text-background"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
