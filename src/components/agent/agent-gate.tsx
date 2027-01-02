"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AskCard } from "@/components/assistant/conversation";
import { Spotlight } from "@/components/assistant/spotlight";
import type { AgentAccess } from "@/lib/agent/access";
import { useAgent } from "@/lib/agent/use-agent";

/** What someone's own agent is doing, and its questions. Nothing to see while it's quiet. */
export function AgentGate({ access }: { access: Exclude<AgentAccess, "off"> }) {
  const { asked, doing } = useAgent(access);
  return (
    <>
      <Spotlight />
      <div role="status" className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-sm md:bottom-6">
        <AnimatePresence>
          {doing && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-2xl border border-border bg-card p-3 text-sm shadow-lg"
            >
              <p className="flex items-center gap-2 px-1 text-muted-foreground">
                <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-(--assistant)" />
                Your agent: {doing.toLowerCase()}
              </p>
              {asked && <div className="mt-2"><AskCard asked={asked} /></div>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
