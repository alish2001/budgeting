"use client";

import { useEffect } from "react";
import { useBudget } from "@/lib/budget-context";
import { readOwner } from "@/lib/device";
import { readLens } from "@/lib/lens";
import { useSyncStatus } from "@/lib/sync-status";
import { describeWithFile } from "@/lib/tagged-file";

/** Where Explore kept its file before tags were part of the spending log. */
const OLD_FILE_KEY = "oversight-lens-v1";

/** Moves that file in with the purchases, once. */
export function OldTaggedFile() {
  const { state, spending, updateSpending } = useBudget();
  const status = useSyncStatus();

  useEffect(() => {
    // Signed in, the account's purchases have to be here first, or the file's would count twice.
    const isSettled = status === "saved" || (status === "signed-out" && !readOwner());
    if (!isSettled) return;
    let text: string | null = null;
    try {
      text = window.localStorage.getItem(OLD_FILE_KEY);
      window.localStorage.removeItem(OLD_FILE_KEY);
    } catch {
      // Storage is blocked, so there is no file either
    }
    const result = text && readLens(text);
    if (!result || "error" in result) return;
    updateSpending(describeWithFile(state, spending, result.lens).log, "Moved your tagged spending");
  }, [status, state, spending, updateSpending]);

  return null;
}
