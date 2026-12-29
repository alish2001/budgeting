"use client";

import { createContext, useContext } from "react";

export interface DetailDialogs {
  /** Enter a salary before tax. With an id, change that income item. */
  openPay: (incomeId?: string) => void;
  /** Track a debt. With an id, change what's owed on that budget item. */
  openDebt: (itemId?: string) => void;
  /** Bring in transactions from a bank's CSV file. */
  openBank: () => void;
}

const DetailDialogsContext = createContext<DetailDialogs | null>(null);
export const DetailDialogsProvider = DetailDialogsContext.Provider;

/** Opens the optional, more detailed forms from anywhere in the plan. */
export function useDetailDialogs(): DetailDialogs {
  const context = useContext(DetailDialogsContext);
  if (!context) throw new Error("Detail dialogs must be opened from inside the dashboard");
  return context;
}
