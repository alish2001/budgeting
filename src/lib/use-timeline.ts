import { useEffect, useRef, useState } from "react";
import { fitWindow, nearestShown, reveal, zoomAround, type TimeWindow } from "@/lib/timeline";

/** Dragging this close to an edge, in pixels, moves on through time. */
const EDGE = 28;

/** Safari’s own event for a trackpad pinch. */
type GestureEvent = MouseEvent & { scale: number };

/**
 * A month you drag to, in a window of time you can close in on: pinch, or use the
 * trackpad, the plus and minus keys, or `show`. Two fingers also move the window.
 */
export function useTimeline(areaRef: React.RefObject<HTMLElement | null>, horizon: number, first: number) {
  // Following a hand is quick; everything else glides
  const [view, setView] = useState({ from: 0, span: horizon, isHeld: false });
  const [chosen, setChosen] = useState(first);
  const month = nearestShown(view, chosen);

  const latest = useRef({ view, month });
  useEffect(() => {
    latest.current = { view, month };
  });

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ month: number; span: number; distance: number } | null>(null);
  const press = useRef({ x: 0, month: 0, hasMoved: false });
  const slide = useRef(0);

  const move = (next: TimeWindow, isHeld: boolean) => {
    const view = { ...fitWindow(next, horizon), isHeld };
    latest.current.view = view;
    setView(view);
  };
  const goTo = (next: number) => {
    const month = Math.min(horizon, Math.max(0, next));
    setChosen(month);
    move(reveal(latest.current.view, month), false);
  };
  /** The next `span` months. */
  const show = (span: number) => move({ from: 0, span }, false);
  const zoomBy = (factor: number) => {
    const { view, month } = latest.current;
    move(zoomAround(month, (month - view.from) / view.span, view.span * factor, horizon), false);
  };

  const shareAt = (clientX: number) => {
    const { left, width } = areaRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - left) / width));
  };
  const lookAt = (clientX: number) => {
    const { from, span } = latest.current.view;
    setChosen(Math.round(from + shareAt(clientX) * span));
  };
  const measure = () => {
    const [a, b] = [...pointers.current.values()];
    return { x: (a.x + b.x) / 2, distance: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  /** While a finger rests against an edge, time keeps coming. */
  const slideAtEdge = () => {
    let last = performance.now();
    const step = (now: number) => {
      const passed = Math.min(50, now - last) / 1000;
      last = now;
      const area = areaRef.current;
      const { view } = latest.current;
      if (area && press.current.hasMoved && !pinch.current) {
        const { left, right } = area.getBoundingClientRect();
        const { x } = press.current;
        const depth = Math.max(0, x - (right - EDGE)) - Math.max(0, left + EDGE - x);
        if (depth !== 0) {
          const speed = Math.min(1, Math.max(-1, depth / EDGE)) * view.span * 0.7;
          const next = fitWindow({ ...view, from: view.from + speed * passed }, horizon);
          if (next.from !== view.from) {
            move(next, true);
            lookAt(x);
          }
        }
      }
      slide.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(slide.current);
    slide.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(slide.current), []);

  const handlers = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || pointers.current.size === 2) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.current.size === 2) {
        const { x, distance } = measure();
        const { from, span } = latest.current.view;
        pinch.current = { month: from + shareAt(x) * span, span, distance };
        // The first finger wasn't picking a month after all
        return setChosen(press.current.month);
      }
      press.current = { x: event.clientX, month: latest.current.month, hasMoved: false };
      lookAt(event.clientX);
      slideAtEdge();
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (!pointers.current.has(event.pointerId)) return;
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch.current) {
        if (pointers.current.size < 2) return;
        const { x, distance } = measure();
        const { month, span, distance: before } = pinch.current;
        return move(zoomAround(month, shareAt(x), (span * before) / distance, horizon), true);
      }
      if (Math.abs(event.clientX - press.current.x) > 6) press.current.hasMoved = true;
      if (press.current.hasMoved) press.current.x = event.clientX;
      lookAt(event.clientX);
    },
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => {
      pointers.current.delete(event.pointerId);
      if (pointers.current.size > 0) return;
      // The finger left over from a pinch doesn't pick a month
      pinch.current = null;
      cancelAnimationFrame(slide.current);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 12, PageDown: -12 }[
        event.key
      ];
      if (event.key === "Home") goTo(0);
      else if (event.key === "End") goTo(horizon);
      else if (event.key === "+" || event.key === "=") zoomBy(1 / 1.5);
      else if (event.key === "-" || event.key === "_") zoomBy(1.5);
      else if (step) goTo(latest.current.month + step * (event.shiftKey ? 12 : 1));
      else return;
      event.preventDefault();
    },
  };

  // React listens passively to these, and the browser would zoom or leave the page itself
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const update = (next: TimeWindow) => {
      const view = { ...fitWindow(next, horizon), isHeld: true };
      latest.current.view = view;
      setView(view);
    };
    const shareOf = (clientX: number) => {
      const { left, width } = area.getBoundingClientRect();
      return Math.min(1, Math.max(0, (clientX - left) / width));
    };
    const handleWheel = (event: WheelEvent) => {
      const { view } = latest.current;
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const at = shareOf(event.clientX);
        // A mouse wheel moves in leaps, a trackpad in crumbs
        const amount = Math.min(40, Math.max(-40, event.deltaY * pixels));
        update(zoomAround(view.from + at * view.span, at, view.span * Math.exp(amount / 100), horizon));
      } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && view.span < horizon) {
        event.preventDefault();
        update({ ...view, from: view.from + ((event.deltaX * pixels) / area.clientWidth) * view.span });
      }
    };
    const handleTouch = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) event.preventDefault();
    };
    let spanBefore = 0;
    const handleGestureStart = (event: Event) => {
      event.preventDefault();
      spanBefore = latest.current.view.span;
    };
    const handleGesture = (event: Event) => {
      event.preventDefault();
      // Fingers on a screen are followed above
      if (pointers.current.size > 0) return;
      const { clientX, scale } = event as GestureEvent;
      const { view } = latest.current;
      const at = shareOf(clientX);
      update(zoomAround(view.from + at * view.span, at, spanBefore / scale, horizon));
    };
    area.addEventListener("wheel", handleWheel, { passive: false });
    area.addEventListener("touchstart", handleTouch, { passive: false });
    area.addEventListener("touchmove", handleTouch, { passive: false });
    area.addEventListener("gesturestart", handleGestureStart);
    area.addEventListener("gesturechange", handleGesture);
    return () => {
      area.removeEventListener("wheel", handleWheel);
      area.removeEventListener("touchstart", handleTouch);
      area.removeEventListener("touchmove", handleTouch);
      area.removeEventListener("gesturestart", handleGestureStart);
      area.removeEventListener("gesturechange", handleGesture);
    };
  }, [areaRef, horizon]);

  return { view, month, goTo, show, handlers };
}
