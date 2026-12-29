import type { LogoState } from "@/lib/ring-shapes";
import { cn } from "@/lib/utils";

const OUTER = 0.805;
const INNER = 0.44;

/** The O, drawn from your month: the gap is what's left over, the notch is today. */
export function LogoMark({ logo: { gap, notch }, className }: { logo: LogoState; className?: string }) {
  return (
    <svg viewBox="-1 -1 2 2" aria-hidden="true" className={cn("logo-mark overflow-visible", className)}>
      <g className="logo-mark-outer">
        <circle
          r={OUTER}
          pathLength={1}
          fill="none"
          stroke="currentColor"
          strokeWidth={0.39}
          strokeDasharray={`${1 - gap} ${gap}`}
          transform="rotate(-90)"
        />
      </g>
      <g className="logo-mark-inner">
        <circle
          r={INNER}
          pathLength={1}
          fill="none"
          stroke="currentColor"
          strokeWidth={0.11}
          strokeDasharray="0.95 0.05"
          transform={`rotate(${-90 + (notch + 0.025) * 360})`}
        />
      </g>
    </svg>
  );
}
