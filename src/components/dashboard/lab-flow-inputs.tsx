"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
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
  // Some keyboards offer a comma as the decimal point. Ours only group digits,
  // so one at the end was typed.
  const [whole, ...rest] = typed.replace(/,$/, ".").replace(/[^\d.]/g, "").split(".");
  const digits = whole.replace(/^0+(?=\d)/, "").slice(0, MAX_WHOLE_DIGITS);
  return rest.length > 0 ? `${digits || "0"}.${rest.join("").slice(0, 2)}` : digits;
}

/** An amount as big as the space allows, drawn over a real text field. */
export function BigAmount({
  label,
  value,
  color,
  onChange,
  isTypedFor = false,
  unit = "money",
}: {
  label: string;
  value: number;
  unit?: "money" | "percent" | "count";
  color: string;
  onChange: (value: number) => void;
  /** Someone else is typing: show the value, and leave the keyboard shut. */
  isTypedFor?: boolean;
}) {
  const [typed, setText] = useState(() => (value > 0 ? String(value) : ""));
  const text = isTypedFor ? (value > 0 ? String(value) : "") : typed;
  // A suggested amount is replaced by the first digit typed, not added to.
  const [isSuggested, setIsSuggested] = useState(value > 0);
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

  const shown = toDisplay(text);
  const size = Math.min(stage.width / widthInEms(unit === "count" ? shown : `$${shown}`), stage.height * 0.9, 340);
  const characters = [...shown];

  const handleChange = (typed: string) => {
    let next = typed;
    if (isSuggested) {
      if (typed.length > shown.length && typed.startsWith(shown)) next = typed.slice(shown.length);
      else if (shown.startsWith(typed)) next = "";
    }
    next = toText(next);
    setIsSuggested(false);
    setText(next);
    onChange(Number(next) || 0);
  };

  return (
    <div ref={stageRef} className="relative min-h-16 w-full flex-1">
      {stage.width > 0 && (
        <motion.div
          aria-hidden="true"
          className={cn(
            "display-number absolute left-1/2 top-1/2 flex whitespace-nowrap font-semibold transition-colors duration-200",
            !text && "text-muted-foreground/50",
          )}
          style={{ fontSize: BASE_SIZE, x: "-50%", y: "-50%" }}
          initial={{ scale: size / BASE_SIZE }}
          animate={{ scale: size / BASE_SIZE }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
        >
          {unit === "money" && <span style={{ color }}>$</span>}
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
          {unit === "percent" && <span style={{ color }}>%</span>}
        </motion.div>
      )}
      <input
        autoFocus
        aria-label={label}
        value={text ? shown : ""}
        placeholder="0"
        autoComplete="off"
        inputMode="decimal"
        enterKeyHint="next"
        onChange={(event) => handleChange(event.target.value)}
        // The drawn caret is always at the end, so the real one is too
        onSelect={({ currentTarget: field }) => {
          const { selectionStart, selectionEnd, value } = field;
          if (selectionStart === selectionEnd && selectionEnd !== value.length) {
            field.setSelectionRange(value.length, value.length);
          }
        }}
        className="absolute inset-0 size-full cursor-text text-base opacity-0 outline-none"
      />
    </div>
  );
}

/** A name in letters that shrink to keep fitting. */
export function BigText({
  label,
  value,
  placeholder,
  color,
  onChange,
  isTypedFor = false,
}: {
  label: string;
  value: string;
  placeholder: string;
  color: string;
  onChange: (value: string) => void;
  isTypedFor?: boolean;
}) {
  const length = Math.max(6, (value || placeholder).length);
  return (
    <input
      autoFocus={!isTypedFor}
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
        fontSize: `clamp(2rem, ${(158 / length).toFixed(1)}vw, 9rem)`,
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
        <span className="text-xl font-semibold tabular-nums sm:text-2xl snug:text-lg squat:text-lg">{shown}</span>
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
    <div role="group" aria-label={label} className="flex shrink-0 flex-wrap justify-center gap-1.5 sm:gap-2 beside:gap-1.5 squat:gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="h-11 rounded-full bg-foreground/[0.07] px-3.5 text-sm font-medium outline-none backdrop-blur-sm transition-[background-color,color,transform] duration-150 hover:bg-foreground/[0.12] active:scale-95 focus-visible:ring-2 focus-visible:ring-ring sm:h-12 sm:px-5 sm:text-base beside:h-11 beside:px-[clamp(0.625rem,1.6vw,0.875rem)] beside:text-sm squat:px-2.5 aria-pressed:bg-foreground aria-pressed:text-background"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
