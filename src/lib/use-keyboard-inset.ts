import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.visualViewport?.addEventListener("resize", onChange);
  return () => window.visualViewport?.removeEventListener("resize", onChange);
}

/**
 * Height covered by an on-screen keyboard. iOS lays the keyboard over the page
 * without resizing it, so anything pinned to the bottom ends up underneath.
 */
export function useKeyboardInset(): number {
  return useSyncExternalStore(
    subscribe,
    () => {
      const viewport = window.visualViewport;
      if (!viewport || viewport.scale > 1.01) return 0;
      const covered = Math.round(window.innerHeight - viewport.height);
      // Browser toolbars change the height a little too; ignore those.
      return covered > 120 ? covered : 0;
    },
    () => 0,
  );
}
