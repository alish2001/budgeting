"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, X } from "lucide-react";
import { AnswerPicture } from "@/components/assistant/answer";
import { Button } from "@/components/ui/button";
import { setBoard, showInExplore, useStage } from "@/lib/assistant/stage";
import { setDashboardView } from "@/lib/url-state";
import { formatWholeMoney } from "@/lib/utils";

/** What the assistant wants to show, on top of the plan. It changes nothing, and it's gone when it's closed. */
export function AssistantBoard() {
  const board = useStage("board");
  const reduceMotion = useReducedMotion();
  const digDeeper = () => {
    setDashboardView("explore");
    void showInExplore({ kind: board?.about ? [board.about] : [] });
  };
  return (
    <AnimatePresence initial={false} mode="wait">
      {board && (
        <motion.section
          key={board.id}
          data-assistant-board
          aria-label={board.answer.title}
          initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduceMotion ? 0 : -8, transition: { duration: 0.14 } }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="mb-10 scroll-mt-20 border-b border-border pb-8"
        >
          <div className="mb-5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="delight-serif-display text-balance text-2xl font-semibold tracking-tight">{board.answer.title}</h2>
              {!board.answer.usual && (
                <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                  {board.answer.months >= 1.5 && board.answer.group !== "month" ? `${formatWholeMoney(board.answer.perMonth)} a month` : `${formatWholeMoney(board.answer.total)} in all`}
                </p>
              )}
            </div>
            <div className="-mr-2 -mt-1 flex shrink-0 items-center">
              <Button variant="ghost" size="sm" className="text-muted-foreground pointer-coarse:h-11" onClick={digDeeper}>Dig deeper <ArrowRight /></Button>
              <Button variant="ghost" size="icon" className="text-muted-foreground pointer-coarse:size-11" aria-label="Close" onClick={() => setBoard(null)}><X /></Button>
            </div>
          </div>
          <AnswerPicture answer={board.answer} isLarge />
        </motion.section>
      )}
    </AnimatePresence>
  );
}
