"use client";

import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { Segmented } from "@/components/dashboard/segmented";
import { VIEW_OPTIONS } from "@/components/dashboard/top-bar";
import { setDashboardView, useDashboardView } from "@/lib/url-state";

/** Thumb-reach navigation, with adding always one tap away. */
export function MobileNav({ onAdd }: { onAdd: () => void }) {
  const view = useDashboardView();
  return (
    <motion.nav
      aria-label="Views"
      initial={{ y: 80 }}
      animate={{ y: 0 }}
      transition={{ type: "spring", stiffness: 300, damping: 32, delay: 0.15 }}
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center gap-2 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden"
    >
      <div data-tour="views" className="rounded-full border border-border bg-popover/90 shadow-xl backdrop-blur-xl">
        <Segmented
          label="View"
          value={view}
          options={VIEW_OPTIONS}
          onChange={setDashboardView}
          className="bg-transparent [&>button]:h-11 [&>button]:px-[clamp(0.25rem,calc(10vw-1.9rem),1.25rem)] max-[374px]:[&>button]:text-xs"
        />
      </div>
      <motion.button
        type="button"
        onClick={onAdd}
        whileTap={{ scale: 0.9 }}
        aria-label="Add an item"
        data-tour="add"
        className="flex size-[3.375rem] items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <Plus className="size-6" />
      </motion.button>
    </motion.nav>
  );
}
