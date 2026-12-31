"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Group, Moment, WorthPoint } from "@/backend/queries";
import { formatCompactMoney } from "@/lib/utils";

/** From the ground up: what's easiest to spend sits closest to zero. */
export const GROUPS: { id: Group; label: string; color: string }[] = [
  { id: "cash", label: "Cash", color: "#2b9fc9" },
  { id: "investments", label: "Investments", color: "#0ea5a0" },
  { id: "crypto", label: "Crypto", color: "#e0a030" },
  { id: "home", label: "Home", color: "#6e5ff0" },
  { id: "vehicles", label: "Vehicles", color: "#9a8cf8" },
  { id: "other", label: "Other", color: "#8b93a7" },
  { id: "debts", label: "Owed", color: "#f0607a" },
];

export const colorOf = (group: Group) => GROUPS.find(({ id }) => id === group)?.color ?? "#8b93a7";

interface WorthChartProps {
  points: WorthPoint[];
  moments: Moment[];
  /** Which point is being looked at. */
  index: number;
  onIndex: (index: number) => void;
  onGrab: () => void;
}

/** Everything owned above the line, everything owed below it, and net worth across both. */
export function WorthChart({ points, moments, index, onIndex, onGrab }: WorthChartProps) {
  const clip = useId();
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const drawing = useMemo(() => {
    if (width === 0 || points.length < 2) return null;
    const owned = GROUPS.filter(({ id }) => id !== "debts");
    const of = (point: WorthPoint, id: Group) => point.groups[id] ?? 0;
    const top = Math.max(...points.map((point) => owned.reduce((sum, { id }) => sum + Math.max(0, of(point, id)), 0)));
    const bottom = Math.min(0, ...points.map((point) => of(point, "debts")));
    const room = { top: 28, bottom: 26 };
    const x = (at: number) => (at / (points.length - 1)) * width;
    const y = (value: number) => room.top + ((top - value) / (top - bottom || 1)) * (height - room.top - room.bottom);
    const path = (values: number[]) => values.map((value, at) => `${at ? "L" : "M"}${x(at).toFixed(1)} ${y(value).toFixed(1)}`).join("");
    const area = (upper: number[], lower: number[]) =>
      `${path(upper)}${lower.map((value, at) => `L${x(at).toFixed(1)} ${y(value).toFixed(1)}`).reverse().join("")}Z`;

    let base = points.map(() => 0);
    const layers = owned.map(({ id, color }) => {
      const upper = points.map((point, at) => base[at] + Math.max(0, of(point, id)));
      const layer = { id, color, d: area(upper, base) };
      base = upper;
      return layer;
    });
    layers.push({ id: "debts", color: colorOf("debts"), d: area(points.map(() => 0), points.map((point) => Math.min(0, of(point, "debts")))) });
    const years = points.flatMap(({ on }, at) => {
      const year = on.slice(0, 4);
      return at > 0 && points[at - 1].on.slice(0, 4) !== year ? [{ year, x: x(at) }] : [];
    });
    return { x, y, layers, line: path(points.map(({ total }) => total)), years, top };
  }, [points, width, height]);

  const marks = useMemo(
    () => moments.flatMap((moment) => {
      const at = points.findIndex(({ on }) => on >= moment.on);
      return at === -1 ? [] : [{ ...moment, at }];
    }),
    [moments, points]);

  const look = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - bounds.left) / bounds.width;
    onIndex(Math.round(Math.min(1, Math.max(0, share)) * (points.length - 1)));
  }, [onIndex, points.length]);

  const point = points[index];
  const near = marks.findLast(({ at }) => at <= index && index - at < points.length * 0.045);
  const headX = drawing ? drawing.x(index) : 0;
  // Every year where there's room for its name.
  const every = drawing ? Math.ceil((drawing.years.length * 52) / Math.max(1, width)) : 1;

  return (
    <div
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Date"
      aria-valuemin={0}
      aria-valuemax={points.length - 1}
      aria-valuenow={index}
      aria-valuetext={point?.on}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        onGrab();
        look(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) look(event);
      }}
      onKeyDown={(event) => {
        const year = (365.25 * 86_400_000 * (points.length - 1)) / Math.max(1, Date.parse(points.at(-1)!.on) - Date.parse(points[0].on));
        const step = { ArrowLeft: -4, ArrowRight: 4, PageDown: -year, PageUp: year, Home: -Infinity, End: Infinity }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        onGrab();
        onIndex(Math.round(Math.min(points.length - 1, Math.max(0, index + step))));
      }}
      className="relative h-[42svh] min-h-52 [@media(max-height:500px)]:min-h-44 w-full cursor-ew-resize touch-pan-y select-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {drawing && point && (
        <svg width={width} height={height} className="absolute inset-0" aria-hidden>
          <defs>
            <clipPath id={clip}>
              <rect x={0} y={0} width={headX} height={height} />
            </clipPath>
          </defs>
          {drawing.years.map(({ year, x }, at) => (
            <text key={year} x={x} y={height - 6} className={`fill-muted-foreground text-[11px] tabular-nums ${at % every ? "opacity-0" : ""}`} textAnchor="middle">
              {year}
            </text>
          ))}
          {/* The whole story, faintly, and the part that has happened by now in full. */}
          <g opacity={0.13}>
            {drawing.layers.map(({ id, color, d }) => <path key={id} d={d} fill={color} />)}
          </g>
          <g clipPath={`url(#${clip})`}>
            {drawing.layers.map(({ id, color, d }) => <path key={id} d={d} fill={color} opacity={0.82} />)}
            <path d={drawing.line} fill="none" stroke="var(--background)" strokeWidth={5} strokeLinejoin="round" />
            <path d={drawing.line} fill="none" stroke="var(--foreground)" strokeWidth={2} strokeLinejoin="round" />
          </g>
          {marks.map(({ at, label, on }) => (
            <circle key={`${on}${label}`} cx={drawing.x(at)} cy={drawing.y(0)} r={at <= index ? 3.5 : 2.5}
              className={at <= index ? "fill-foreground" : "fill-muted-foreground"} stroke="var(--background)" strokeWidth={1.5} />
          ))}
          <line x1={headX} x2={headX} y1={18} y2={height - 22} stroke="var(--foreground)" strokeWidth={1} opacity={0.5} />
          <circle cx={headX} cy={drawing.y(point.total)} r={6} fill="var(--foreground)" stroke="var(--background)" strokeWidth={3} />
          <text x={4} y={14} className="fill-muted-foreground text-[11px]">{formatCompactMoney(drawing.top)} owned</text>
        </svg>
      )}
      {near && drawing && (
        <p
          key={near.label + near.on}
          className="pointer-events-none absolute top-0 whitespace-nowrap rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background duration-300 animate-in fade-in-0 slide-in-from-bottom-1"
          style={headX > width / 2 ? { right: Math.max(0, width - headX) } : { left: headX }}
        >
          {near.label}
        </p>
      )}
    </div>
  );
}
