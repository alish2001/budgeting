"use client";

import { createContext, useContext } from "react";

/** Stands for the part of a typed-in net worth that isn't listed as an asset. */
export const UNLISTED = "unlisted";

export interface DetailDialogs {
  /** Enter a salary before tax. With an id, change that income item. */
  openPay: (incomeId?: string) => void;
  /** Track a debt. With an id, change what's owed on that budget item. */
  openDebt: (itemId?: string) => void;
  /** Bring in transactions from a bank's CSV file. */
  openBank: () => void;
  /** Connect a bank. With an id, go on with one that is: look over its accounts, or sign in again. */
  openBanks: (bankId?: string) => void;
  /** Bring in accounts and transactions from Lunch Money. */
  openLunchMoney: () => void;
  /** Add something you own. With an id, change it; with `UNLISTED`, sort out the rest. */
  openAsset: (assetId?: string) => void;
}

const DetailDialogsContext = createContext<DetailDialogs | null>(null);
export const DetailDialogsProvider = DetailDialogsContext.Provider;

/** Opens the optional, more detailed forms from anywhere in the plan. */
export function useDetailDialogs(): DetailDialogs {
  const context = useContext(DetailDialogsContext);
  if (!context) throw new Error("Detail dialogs must be opened from inside the dashboard");
  return context;
}
