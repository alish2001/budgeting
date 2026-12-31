"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { CELL, css, hash, toRgbFromCss } from "@/components/dashboard/simulation-field";
import { getTickStep, getValueRange, type TimeWindow } from "@/lib/timeline";
import { formatMoneyMark, formatShortMonth } from "@/lib/utils";

/** How far across a wide page the headline reaches. */
const HEADLINE_SHARE = 0.6;

export interface Marker {
  label: string;
  month: number;
}

interface FutureFieldProps {
  /** The same plan at different returns, lowest first. Each has a value for every month. */
  paths: number[][];
  /** The plan before trying anything, when something is being tried. */
  baseline: number[] | null;
  /** Where in time someone is looking. */
  month: number;
  /** What the width between the edges of the page covers. Held means a hand is moving it. */
  view: TimeWindow & { isHeld: boolean };
  markers: Marker[];
  /** Height of the headline over the field: the path stays under it on narrow screens. */
  headroom: number;
  /** Width of that headline. On wide screens the path climbs past its end. */
  headlineWidth: number;
  /** Width of the page the field spills out of. */
  contentWidth: number;
  className?: string;
}

/** Your plan as a stream through the years, to scale: lit up to where you are, open after it. */
export function FutureField({ className, ...props }: FutureFieldProps) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goal = useRef(props);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    goal.current = props;
    redraw.current();
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let frame = 0;
    let isVisible = true;
    let last = performance.now();
    const now = {
      paths: goal.current.paths.map((path) => [...path]),
      month: goal.current.month,
      from: goal.current.view.from,
      span: goal.current.view.span,
      reach: goal.current.headlineWidth,
      markers: new Map<string, number>(),
      // Grows from today to the far end when it first appears
      reveal: reduceMotion ? 1 : 0,
    };

    const isNarrow = () => goal.current.contentWidth < 640;
    const left = () => (width - goal.current.contentWidth) / 2;
    const floor = () => height - 30;
    const xAt = (month: number) => left() + ((month - now.from) / now.span) * goal.current.contentWidth;
    const monthAt = (x: number) => now.from + ((x - left()) / goal.current.contentWidth) * now.span;
    let range = getValueRange(0, 1, now.span);
    let ceiling = 0;
    const yAt = (value: number) =>
      floor() - ((value - range.low) / (range.high - range.low)) * (floor() - ceiling);
    /** Fits the amounts on screen, so the scale follows the window as it moves. */
    const measure = () => {
      const lines = [now.paths[(now.paths.length - 1) / 2]];
      if (goal.current.baseline) lines.push(goal.current.baseline);
      const until = now.from + now.span;
      let least = Infinity;
      let most = -Infinity;
      for (const line of lines) {
        const note = (value: number) => {
          least = Math.min(least, value);
          most = Math.max(most, value);
        };
        note(read(line, now.from));
        note(read(line, until));
        for (let month = Math.ceil(now.from); month < until; month += 1) note(line[month]);
      }
      range = getValueRange(least, most, now.span);
      if (isNarrow()) {
        ceiling = goal.current.headroom + 40;
        return;
      }
      ceiling = height * 0.13;
      // Close up, the path can be high from the start: lower it just enough to pass under the headline
      const beside = Math.min(until, monthAt(left() + now.reach + 16));
      const room = floor() - goal.current.headroom - 24;
      let needed = ceiling;
      for (const line of lines) {
        const note = (value: number) => {
          const share = (value - range.low) / (range.high - range.low);
          if (share > 0) needed = Math.max(needed, floor() - room / share);
        };
        note(read(line, now.from));
        note(read(line, beside));
        for (let month = Math.ceil(now.from); month < beside; month += 1) note(line[month]);
      }
      ceiling += (needed - ceiling) * range.closeness;
    };
    const read = (path: number[], month: number) => {
      const at = Math.min(path.length - 1, Math.max(0, month));
      const low = Math.floor(at);
      return path[low] + ((path[low + 1] ?? path[low]) - path[low]) * (at - low);
    };
    const trace = (path: number[], from: number, to: number, sway = 0, time = 0) => {
      context.beginPath();
      const point = (month: number) => {
        const drift = sway * Math.sin(time / 1700 + month / 40 + sway) * (month / 360);
        context.lineTo(xAt(month), yAt(read(path, month)) + drift);
      };
      // Always the same months, or bumps would shimmer as the window moves
      const stride = Math.max(1, Math.ceil(now.span / 120));
      point(from);
      for (let month = (Math.floor(from / stride) + 1) * stride; month < to; month += stride) point(month);
      point(to);
    };

    const draw = (time: number) => {
      const style = getComputedStyle(canvas);
      const ink = toRgbFromCss(style.color);
      const color = toRgbFromCss(style.borderTopColor);
      const isDark = ink[0] > 128;
      const { baseline, headroom, contentWidth } = goal.current;
      const middle = (now.paths.length - 1) / 2;
      const main = now.paths[middle];
      const end = Math.min(main.length - 1, monthAt(width)) * now.reveal;
      const start = Math.min(end, Math.max(0, monthAt(0)));
      const here = Math.max(start, Math.min(now.month, end));
      const hereX = xAt(here);
      const narrow = isNarrow();
      const right = left() + contentWidth;
      /** How present something at `x` is: it fades as it leaves the page. */
      const getPresence = (x: number) => 1 - Math.min(1, Math.max(0, left() - x - 2, x - right - 2) / 24);
      measure();
      context.clearRect(0, 0, width, height);
      context.lineCap = "round";
      context.font = `500 ${narrow ? 11 : 12}px ${style.fontFamily}`;

      context.save();
      context.beginPath();
      context.rect(0, 0, width, floor() + 1);
      context.clip();
      // What other returns would do. Faint until here, then all as likely as each other
      now.paths.forEach((path, index) => {
        if (index === middle) return;
        const near = 1 - Math.abs(index - middle) / (middle + 1);
        context.lineWidth = 1;
        const gradient = context.createLinearGradient(xAt(start), 0, xAt(end) + 1, 0);
        gradient.addColorStop(0, css(color, 0.04));
        gradient.addColorStop(Math.min(0.99, Math.max(0, (here - start) / Math.max(1, end - start))), css(color, 0.1 + near * 0.12));
        gradient.addColorStop(1, css(color, 0.22 + near * 0.4));
        context.strokeStyle = gradient;
        trace(path, start, end, reduceMotion ? 0 : (index - middle) * 0.5, time);
        context.stroke();
      });
      if (range.closeness > 0) {
        // Far ahead they spread well past what's on screen, so they dissolve under the headline
        const haze = context.createLinearGradient(0, headroom, 0, headroom + 60);
        haze.addColorStop(0, `rgb(0 0 0 / ${range.closeness})`);
        haze.addColorStop(1, "rgb(0 0 0 / 0)");
        context.globalCompositeOperation = "destination-out";
        context.fillStyle = haze;
        const clear = narrow ? width : left() + now.reach + 16;
        context.fillRect(0, 0, clear, headroom + 60);
        for (let x = clear; x < width; x += 4) {
          context.globalAlpha = Math.max(0, 1 - (x - clear) / (contentWidth * 0.2));
          if (context.globalAlpha === 0) break;
          context.fillRect(x, 0, 4, headroom + 60);
        }
      }
      context.restore();

      // Money up the side
      const rough = (range.high - range.low) / (narrow ? 3 : 4);
      const power = 10 ** Math.floor(Math.log10(rough));
      const nice = [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((unit) => unit >= rough)!;
      context.lineWidth = 1;
      context.textBaseline = "alphabetic";
      const amounts: { text: string; y: number }[] = [];
      for (let step = Math.ceil(range.low / nice); step * nice <= range.high + (range.high - range.low) * 0.05; step += 1) {
        const amount = step * nice || 0;
        const y = Math.round(yAt(amount)) + 0.5;
        const isUnderHeadline = y < headroom + 26;
        context.strokeStyle = css(ink, amount === 0 ? 0.2 : 0.07);
        context.beginPath();
        context.moveTo(isUnderHeadline && !narrow ? left() + contentWidth * 0.62 : left(), y);
        context.lineTo(right, y);
        if (amount === 0 || !isUnderHeadline || !narrow) context.stroke();
        if ((amount !== 0 || range.low < 0) && !isUnderHeadline && y < floor() - 4)
          amounts.push({ text: formatMoneyMark(amount, nice), y: y - 6 });
      }
      // Close up nothing starts at zero, but the path still needs its ground
      context.strokeStyle = css(ink, 0.2 * range.closeness);
      context.beginPath();
      context.moveTo(left(), Math.round(floor()) + 0.5);
      context.lineTo(right, Math.round(floor()) + 0.5);
      context.stroke();

      // Time along the bottom, around the month you're looking at
      const label = (text: string, x: number) => {
        const half = context.measureText(text).width / 2;
        const middle = Math.min(right - half, Math.max(left() + half, x));
        return { text, middle, from: middle - half, to: middle + half };
      };
      context.textAlign = "center";
      const current = label(formatShortMonth(Math.round(now.month)), hereX);
      context.fillStyle = css(ink);
      context.fillText(current.text, current.middle, height - 8);
      const step = getTickStep(now.span, narrow ? 4 : 7);
      for (let month = Math.ceil(monthAt(left() - 26) / step) * step; xAt(month) < right + 26; month += step) {
        if (month < 0) continue;
        const text = month === 0 ? "Today" : step < 12 ? formatShortMonth(month) : String(new Date().getFullYear() + month / 12);
        const mark = label(text, xAt(month));
        if (mark.from < current.to + 10 && mark.to > current.from - 10) continue;
        context.fillStyle = css(ink, 0.5 * getPresence(xAt(month)));
        context.fillText(text, mark.middle, height - 8);
      }

      // Light hanging from the part of the path you've reached
      const fade = context.createLinearGradient(0, 0, 0, 1);
      const strength = isDark ? 0.42 : 0.26;
      fade.addColorStop(0, css(color, strength));
      fade.addColorStop(0.35, css(color, strength * 0.34));
      fade.addColorStop(1, css(color, 0));
      context.fillStyle = fade;
      for (let x = Math.max(0, xAt(0)); x < hereX; x += 2) {
        const y = yAt(read(main, monthAt(x)));
        const fold = 0.5 + 0.28 * Math.sin(x / 47 + time / 2300) + 0.22 * Math.sin(x / 17 - time / 1700);
        const deep = (floor() - y) * (0.55 + 0.45 * fold);
        if (deep <= 1) continue;
        context.save();
        context.globalAlpha = 0.55 + 0.45 * fold;
        context.translate(x, y);
        context.scale(1, deep);
        context.fillRect(0, 0, 2, 1);
        context.restore();
      }

      if (baseline) {
        context.setLineDash([1, 6]);
        context.lineWidth = 1.5;
        context.strokeStyle = css(ink, 0.65);
        trace(baseline, start, end);
        context.stroke();
        context.setLineDash([]);
      }

      context.lineWidth = 2;
      context.strokeStyle = css(color, 0.5);
      trace(main, here, end);
      context.stroke();
      context.lineWidth = 3;
      context.strokeStyle = css(color);
      trace(main, start, here);
      context.stroke();

      if (!reduceMotion) {
        const seconds = time / 1000;
        const count = Math.round(20 + width / 24);
        for (let index = 0; index < count; index += 1) {
          const life = seconds / (2.4 + hash(index, 1) * 3) + hash(index, 2);
          const turn = Math.floor(life);
          const age = life - turn;
          const month = start + (here - start) * hash(index, turn + 10) ** 0.7;
          const x = xAt(month);
          const y = yAt(read(main, month)) + age * height * (0.05 + hash(index, 4) * 0.2);
          if (y > floor() - 4) continue;
          for (let tail = 0; tail < 3; tail += 1) {
            context.fillStyle = css(index % 4 === 0 ? ink : color, Math.sin(age * Math.PI) * 0.75 * 0.5 ** tail);
            context.fillRect(Math.floor(x / CELL) * CELL, Math.floor((y - tail * CELL) / CELL) * CELL, CELL - 0.5, CELL - 0.5);
          }
        }
      }

      // Milestones stand on the path. Names go up in steps, so neighbours don't touch
      const taken: { from: number; to: number; y: number }[] = [];
      const placed = [...goal.current.markers]
        .filter((marker) => getPresence(xAt(now.markers.get(marker.label) ?? marker.month)) > 0)
        .sort((a, b) => b.month - a.month);
      for (const marker of placed) {
        const month = now.markers.get(marker.label) ?? marker.month;
        if (month > end) continue;
        const x = xAt(month);
        const y = yAt(read(main, month));
        const isPast = month <= here + 0.5;
        const size = context.measureText(marker.label).width;
        const alignsLeft = x - size - 8 < left();
        const span = alignsLeft ? { from: x - 4, to: x + size + 8 } : { from: x - size - 8, to: x + 4 };
        let textY = y - (narrow ? 26 : 40);
        // A name to the right of its mark would sit on the climbing path
        if (alignsLeft) textY = Math.min(textY, yAt(read(main, monthAt(span.to))) - 12);
        while (taken.some((other) => other.from < span.to && other.to > span.from && Math.abs(other.y - textY) < 18)) textY -= 18;
        taken.push({ ...span, y: textY });
        if (textY < headroom + 14 && (narrow || span.from < left() + contentWidth * 0.6)) continue;
        context.globalAlpha = getPresence(x);
        context.strokeStyle = css(ink, isPast ? 0.55 : 0.25);
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(Math.round(x) + 0.5, y - 4);
        context.lineTo(Math.round(x) + 0.5, textY - 10);
        context.stroke();
        context.fillStyle = css(isPast ? color : ink, isPast ? 1 : 0.6);
        context.fillRect(Math.round(x) - 3, Math.round(y) - 3, 7, 7);
        context.fillStyle = css(ink, isPast ? 1 : 0.6);
        context.textAlign = alignsLeft ? "left" : "right";
        context.fillText(marker.label, alignsLeft ? x + 7 : x - 7, textY);
        context.globalAlpha = 1;
      }

      // An amount gives way to a milestone's name, or the path, in the same spot
      context.fillStyle = css(ink, 0.5);
      context.textAlign = "left";
      for (const { text, y } of amounts) {
        const to = left() + context.measureText(text).width + 6;
        if (taken.some((name) => name.from < to && Math.abs(name.y - y) < 16)) continue;
        const ends = [left(), to].map((x) => yAt(read(main, monthAt(x))));
        if (range.closeness > 0.5 && Math.min(...ends) < y + 4 && Math.max(...ends) > y - 12) continue;
        context.fillText(text, left(), y);
      }

      // Where you are
      const hereY = yAt(read(main, here));
      context.strokeStyle = css(ink, 0.35);
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(Math.round(hereX) + 0.5, hereY);
      context.lineTo(Math.round(hereX) + 0.5, floor());
      context.stroke();
      const background = toRgbFromCss(style.backgroundColor);
      context.fillStyle = css(background);
      context.fillRect(Math.round(hereX) - 9, Math.round(hereY) - 9, 18, 18);
      context.fillStyle = css(ink);
      context.fillRect(Math.round(hereX) - 6, Math.round(hereY) - 6, 12, 12);
    };

    const settle = (pull: number) => {
      const { paths, month, markers, view } = goal.current;
      now.reach += (goal.current.headlineWidth - now.reach) * pull;
      const follow = view.isHeld ? Math.min(1, pull * 4) : pull;
      // Even steps of zoom, not of months, or the last stretch would rush by
      const zoomed = Math.exp(Math.log(now.span) + Math.log(view.span / now.span) * follow);
      const change = view.span - now.span;
      // The start keeps pace with the span, so whatever they meet at stays put
      now.from += (view.from - now.from) * (Math.abs(change) > 1e-3 ? (zoomed - now.span) / change : follow);
      now.span = zoomed;
      now.month += (month - now.month) * Math.min(1, pull * 3);
      now.paths = paths.map((path, index) =>
        path.map((value, at) => {
          const from = now.paths[index]?.[at] ?? value;
          return from + (value - from) * pull;
        }),
      );
      for (const { label, month: at } of markers) {
        const from = now.markers.get(label) ?? at;
        now.markers.set(label, from + (at - from) * pull);
      }
    };
    const tick = (time: number) => {
      const passed = Math.min(50, time - last);
      last = time;
      settle(1 - Math.exp((-9 * passed) / 1000));
      now.reveal = Math.min(1, now.reveal + (1 - now.reveal) * (1 - Math.exp((-4.5 * passed) / 1000)) + 0.0005);
      draw(time);
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!isVisible || width === 0) return;
      if (reduceMotion) {
        settle(1);
        return draw(0);
      }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    redraw.current = reduceMotion ? run : () => {};

    const resizing = new ResizeObserver(() => {
      // Not contentRect: the border only carries a colour
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.setTransform(density, 0, 0, density, 0, 0);
      run();
    });
    const watching = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      run();
    });
    resizing.observe(canvas);
    watching.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      watching.disconnect();
      redraw.current = () => {};
    };
  }, [reduceMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
