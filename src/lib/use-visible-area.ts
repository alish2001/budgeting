import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", onChange);
  viewport?.addEventListener("scroll", onChange);
  return () => {
    viewport?.removeEventListener("resize", onChange);
    viewport?.removeEventListener("scroll", onChange);
  };
}

function getSnapshot(): string {
  const viewport = window.visualViewport;
  if (!viewport || viewport.scale > 1.01) return "";
  // Browser toolbars change the height a little too; ignore those.
  if (window.innerHeight - viewport.height <= 120) return "";
  return `${Math.round(viewport.offsetTop)},${Math.round(viewport.height)}`;
}

/**
 * The part of the page left uncovered by an on-screen keyboard, or null while
 * there isn't one. iOS lays the keyboard over the page without resizing it, and
 * may also slide the page up, so both the offset and the height matter.
 */
export function useVisibleArea(): { top: number; height: number; below: number } | null {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => "");
  if (!snapshot) return null;
  const [top, height] = snapshot.split(",").map(Number);
  return { top, height, below: Math.max(0, window.innerHeight - top - height) };
}
