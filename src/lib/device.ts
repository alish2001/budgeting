/** Account identity only. Signed-in financial data lives on the server. */
export interface Person {
  id: string;
  name: string;
  email: string;
}

const OWNER_KEY = "oversight-owner";
/** The version this browser last agreed on with the account, and what it showed for each asset and debt. */
export const SYNCED_KEY = "oversight-synced";
/** There are changes here that the owner's account doesn't have. */
const UNSAVED_KEY = "oversight-unsaved";
const CHANGE_EVENT = "oversight:ownerchange";

/** About the browser, not the person. Anything else named oversight-* goes when they sign out. */
const STAYS = new Set(["oversight-tour-seen", "oversight-plan-sort"]);

let isForgotten = false;
/** Once true, this page holds data that has to go, and may neither store nor send it. */
export const isDeviceForgotten = () => isForgotten;

let cached: { text: string | null; owner: Person | null } = { text: null, owner: null };

function parseOwner(text: string | null): Person | null {
  try {
    const { id, name, email } = JSON.parse(text ?? "null") ?? {};
    return [id, name, email].every((part) => typeof part === "string") ? { id, name, email } : null;
  } catch {
    return null;
  }
}

export function readOwner(): Person | null {
  let text: string | null = null;
  try {
    text = window.localStorage.getItem(OWNER_KEY);
  } catch {
    // Storage is blocked
  }
  if (text !== cached.text) cached = { text, owner: parseOwner(text) };
  return cached.owner;
}

export function setOwner(owner: Person): void {
  window.localStorage.setItem(OWNER_KEY, JSON.stringify(owner));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeToOwner(onChange: (event: Event) => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** Removes everything personal. The page has to be reloaded afterwards. */
export function forgetDevice(): void {
  isForgotten = true;
  // The owner first: other tabs watch it, and stop before they see an empty plan
  window.localStorage.removeItem(OWNER_KEY);
  for (const key of Object.keys(window.localStorage)) {
    if (key.startsWith("oversight-") && !STAYS.has(key)) window.localStorage.removeItem(key);
  }
}

/** Reloads when another tab signs out or in as someone else, before this one can save what it still shows. */
export function watchOwner(): () => void {
  let known = readOwner()?.id;
  const check = (event: Event) => {
    if (event instanceof StorageEvent && event.key !== OWNER_KEY && event.key !== null) return;
    const next = readOwner()?.id;
    if (next === known) return;
    // Signing in here is what this page is waiting for, but another tab's sign-in changed what's stored
    if (known !== undefined || event instanceof StorageEvent) {
      isForgotten = true;
      window.location.reload();
    }
    known = next;
  };
  return subscribeToOwner(check);
}

export function setUnsaved(isUnsaved: boolean): void {
  if (isUnsaved) window.localStorage.setItem(UNSAVED_KEY, "true");
  else window.localStorage.removeItem(UNSAVED_KEY);
}

export function hasUnsaved(): boolean {
  return window.localStorage.getItem(UNSAVED_KEY) !== null;
}

export const GUEST_KEY = "oversight-entering";
export const isAwaitingAccount = (): boolean => readOwner() !== null;

// Only a fresh signed-out session can write a guest plan. An expired tab
// already showing an account must never persist its in-memory balance.
let guest = false;
export function allowGuestStorage(value: boolean) { guest = value; }
export const usesAccountStorage = () => !!readOwner() && !guest;
