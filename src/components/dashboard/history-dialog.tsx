"use client";

import { ChevronRight, History } from "lucide-react";
import type { PastStart } from "@/components/rewind/past-dialog";
import { useOwner } from "@/lib/account";
import { accountBooks } from "@/lib/account-books";
import { localToday } from "@/lib/bank-csv";
import { HAS_BACKEND } from "@/lib/has-backend";
import { loadLater } from "@/lib/load-later";
import { pastSource } from "@/lib/past-source";
import { forgetWorthHistory } from "@/lib/worth-history";

const PastDialog = loadLater(() => import("@/components/rewind/past-dialog").then((module) => module.PastDialog));

const source = {
  ...pastSource,
  // What was typed a moment ago has to be there to be found
  pastList: async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await accountBooks.finish().catch(() => undefined);
    return pastSource.pastList();
  },
};

/** Rewind's form, over the plan: the same asset or debt, with what happened to it before today. */
export function HistoryDialog({ start, onClose, onSaved }: { start: PastStart | null; onClose: () => void; onSaved?: () => void }) {
  if (!start) return null;
  return (
    <PastDialog
      isOpen onOpenChange={(isOpen) => !isOpen && onClose()} today={localToday()} source={source} start={start}
      onSaved={() => {
        forgetWorthHistory();
        onSaved?.();
      }}
    />
  );
}

/** Only an account remembers what came before, so without one this isn't there. */
export function HistoryButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  const owner = useOwner();
  if (!HAS_BACKEND || !owner) return null;
  return (
    <button
      type="button" onClick={onClick}
      className="-mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 text-left text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <History aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0" />
    </button>
  );
}
