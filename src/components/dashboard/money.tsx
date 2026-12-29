"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

const TIMING = { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const FADE = { duration: 220, easing: "ease-out" };

interface MoneyProps {
  value: number;
  /** Round to dollars, for large or fast-changing figures. */
  whole?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

/** An amount whose digits roll when it changes. */
export function Money({ value, whole = false, className, style }: MoneyProps) {
  const rounded = whole ? Math.round(value) : Math.round(value * 100) / 100;
  const showCents = !whole && !Number.isInteger(rounded);
  const format: Format = {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 0,
  };

  return (
    <span className={className} style={style}>
      <span aria-hidden="true">
        <NumberFlow
          value={rounded}
          locales="en-US"
          format={format}
          transformTiming={TIMING}
          spinTiming={TIMING}
          opacityTiming={FADE}
        />
      </span>
      <span className="sr-only">
        {whole ? formatWholeMoney(rounded) : formatMoney(rounded)}
      </span>
    </span>
  );
}
