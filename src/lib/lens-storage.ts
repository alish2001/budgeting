import { useSyncExternalStore } from "react";
import { parseLens, serializeLens, type Lens } from "@/lib/lens";

/**
 * Kept on this device, apart from the plan and from the transactions it's
 * compared with. It never goes into a share link.
 */
export const LENS_STORAGE_KEY = "oversight-lens-v1";
const CHANGE_EVENT = "oversight:lenschange";

let cached: { text: string | null; lens: Lens | null } = { text: null, lens: null };
/** Used when the browser won't store it, so it still works until the page closes. */
let unsaved: Lens | null = null;

export function readStoredLens(): Lens | null {
  if (unsaved) return unsaved;
  let text: string | null = null;
  try {
    text = localStorage.getItem(LENS_STORAGE_KEY);
  } catch {
    return null;
  }
  if (text !== cached.text) {
    let lens: Lens | null = null;
    try {
      const result = text ? parseLens(JSON.parse(text)) : null;
      if (result && "lens" in result) lens = result.lens;
    } catch {
      // Damaged, so start over.
    }
    cached = { text, lens };
  }
  return cached.lens;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useStoredLens(): Lens | null {
  return useSyncExternalStore(subscribe, readStoredLens, () => null);
}

/** Returns whether it will still be here next time. */
export function storeLens(lens: Lens | null): boolean {
  unsaved = null;
  let isSaved = true;
  try {
    if (lens) localStorage.setItem(LENS_STORAGE_KEY, serializeLens(lens));
    else localStorage.removeItem(LENS_STORAGE_KEY);
  } catch {
    unsaved = lens;
    isSaved = false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return isSaved;
}
