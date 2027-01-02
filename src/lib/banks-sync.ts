import { useSyncExternalStore } from "react";
import { callApi } from "@/lib/api";
import type { BankFailure, BankReview, Banks, Place } from "@/lib/banks";

export interface BanksSync {
  /** Null until known, and whenever nobody is signed in. */
  state: Banks | null;
  isSyncing: boolean;
  /** A sync starts as soon as everything here is saved. Lazy is one nobody asked for, so it stays quiet. */
  wanted: "now" | "lazy" | null;
  /** What's running was asked for. */
  isLoud: boolean;
  /** The last try never got an answer. */
  isUnreachable: boolean;
}

const INITIAL: BanksSync = { state: null, isSyncing: false, wanted: null, isLoud: false, isUnreachable: false };
let current = INITIAL;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getBanksSync = () => current;

export function setBanksSync(next: Partial<BanksSync>) {
  current = { ...current, ...next };
  listeners.forEach((listener) => listener());
}

/** The connected banks and how syncing goes. Nothing ever changes here without a database. */
export function useBanksSync(): BanksSync {
  return useSyncExternalStore(subscribe, getBanksSync, () => INITIAL);
}

export function requestBankSync(wanted: "now" | "lazy" = "now") {
  setBanksSync({ wanted: current.wanted === "now" ? "now" : wanted, isUnreachable: false });
}

export class BankProblem extends Error {
  constructor(readonly reason: BankFailure) {
    super(reason);
  }
}

async function ask<Result>(path: string, method: "GET" | "POST" | "PUT" | "DELETE", body?: unknown): Promise<Result> {
  const response = await callApi(`/api/banks${path}`, { method, ...(body !== undefined && { body }) }).catch(() => null);
  if (!response) throw new BankProblem("unreachable");
  const answer = (await response.json().catch(() => null)) as { problem?: BankFailure } | null;
  if (response.status === 422) throw new BankProblem(answer?.problem ?? "failed");
  if (!response.ok || !answer) throw new BankProblem("failed");
  return answer as Result;
}

const keep = (state: Banks) => setBanksSync({ state });

export const readBanks = () => ask<Banks>("", "GET").then(keep);
export const syncBanks = (isLazy: boolean) => ask<{ hasChanged: boolean; state: Banks }>(isLazy ? "/sync?lazy=1" : "/sync", "POST");
export const reviewBank = (id: string) => ask<BankReview>(`/${id}`, "GET");
export const placeAccounts = (id: string, places: Record<string, Place>) => ask<Banks>(`/${id}`, "PUT", { places }).then(keep);
export const disconnectBank = (id: string) => ask<Banks>(`/${id}`, "DELETE").then(keep);

/** What Plaid's window gives back: https://plaid.com/docs/link/web/#onsuccess */
interface Picked {
  institution: { name: string; institution_id: string } | null;
  accounts: { name: string; mask: string | null }[];
}
interface PlaidWindow {
  create(options: {
    token: string;
    onSuccess: (publicToken: string, picked: Picked) => void;
    onExit: (error: { error_code?: string } | null) => void;
  }): { open(): void; destroy(): void };
}
declare global {
  interface Window {
    Plaid?: PlaidWindow;
  }
}

const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

/** Only once someone wants to connect a bank: nobody else has to load anything from Plaid. */
function loadPlaid(): Promise<PlaidWindow> {
  if (window.Plaid) return Promise.resolve(window.Plaid);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => (window.Plaid ? resolve(window.Plaid) : reject(new BankProblem("unreachable")));
    script.onerror = () => {
      script.remove();
      reject(new BankProblem("unreachable"));
    };
    document.head.append(script);
  });
}

/**
 * Opens Plaid's own window, where people sign in to their bank. Nothing typed there ever
 * reaches this page. Gives back what was connected, or null when they closed it.
 */
export async function openPlaid(bankId: string | null, onOpen: () => void): Promise<{ publicToken: string; picked: Picked } | null> {
  const [plaid, { token }] = await Promise.all([loadPlaid(), ask<{ token: string }>("/link", "POST", { bankId })]);
  return new Promise((resolve) => {
    const handler = plaid.create({
      token,
      onSuccess: (publicToken, picked) => {
        resolve({ publicToken, picked });
        handler.destroy();
      },
      onExit: () => {
        resolve(null);
        handler.destroy();
      },
    });
    onOpen();
    handler.open();
  });
}

export const connectBank = ({ publicToken, picked }: { publicToken: string; picked: Picked }) =>
  ask<{ id: string; review: BankReview | null }>("", "POST", {
    publicToken, name: picked.institution?.name ?? "", institutionId: picked.institution?.institution_id ?? "",
    accounts: picked.accounts.map(({ name, mask }) => ({ name, mask })),
  });
