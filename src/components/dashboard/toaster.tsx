"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useBudget } from "@/lib/budget-context";

const VISIBLE_MS = 7000;
const VISIBLE_INFO_MS = 2200;

/** Says what just happened and offers a way back. */
export function Toaster({ onDownloadBackup }: { onDownloadBackup: () => void }) {
  const { notice, undo, persistFailed } = useBudget();
  const [dismissedId, setDismissedId] = useState(0);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(
      () => setDismissedId(notice.id),
      notice.canUndo ? VISIBLE_MS : VISIBLE_INFO_MS,
    );
    return () => window.clearTimeout(timer);
  }, [notice]);

  const isVisible = notice !== null && notice.id > dismissedId;

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:top-auto"
    >
      {persistFailed && (
        <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl bg-destructive px-4 py-3 text-sm text-white shadow-xl">
          This browser isn’t saving your changes. Its storage may be full or blocked.
          <button type="button" onClick={onDownloadBackup} className="shrink-0 font-semibold underline underline-offset-4">
            Download backup
          </button>
        </div>
      )}
      <AnimatePresence mode="popLayout">
        {isVisible && (
          <motion.div
            key={notice.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 480, damping: 36 }}
            className="pointer-events-auto flex h-12 max-w-full items-center gap-1 rounded-full bg-foreground pl-5 pr-2 text-sm text-background shadow-xl"
          >
            <span className="min-w-0 truncate pr-3">{notice.message}</span>
            {notice.canUndo && (
              <button
                type="button"
                onClick={undo}
                className="h-9 shrink-0 rounded-full px-4 font-semibold outline-none transition-colors hover:bg-background/15 focus-visible:ring-2 focus-visible:ring-background"
              >
                Undo
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
