"use client";

import { useState } from "react";
import { Segmented } from "@/components/dashboard/segmented";
import { Reveal } from "@/components/dashboard/reveal";
import { Button } from "@/components/ui/button";
import { setAccess, useAgentAccess, type AgentAccess } from "@/lib/agent/access";
import { INSTRUCTIONS } from "@/lib/agent/instructions";

const HINTS: Record<AgentAccess, string> = {
  off: "Let ChatGPT, Claude or another agent use this page",
  look: "It can read your plan and purchases, and try things in Lab",
  change: "It can also make changes. The page asks you first, every time",
};

/** Letting your own agent in, for this device only. */
export function AgentSection() {
  const access = useAgentAccess();
  const [copied, setCopied] = useState<"" | "Copied" | "Couldn’t copy">("");

  const copy = () => {
    navigator.clipboard.writeText(INSTRUCTIONS).then(() => setCopied("Copied"), () => setCopied("Couldn’t copy"));
  };

  return (
    <section aria-label="Your own agent" className="py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h3 className="font-medium">Your own agent</h3>
          <p className="text-sm text-muted-foreground">{HINTS[access]}</p>
        </div>
        <Segmented
          label="Your own agent"
          value={access}
          onChange={setAccess}
          options={[{ value: "off", label: "Off" }, { value: "look", label: "Look" }, { value: "change", label: "Change" }]}
        />
      </div>
      {access !== "off" && (
        <Reveal>
          <div className="space-y-3 pt-4 text-sm text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">ChatGPT’s desktop app</span> finds the tools by itself: open Oversight in its own browser.{" "}
              <span className="font-medium text-foreground">Claude in Chrome</span> has to be told once in each conversation.
            </p>
            <div className="flex items-center gap-3">
              <Button variant="outline" className="pointer-coarse:h-11" onClick={copy}>Copy message for Claude</Button>
              <span role="status">{copied}</span>
            </div>
            <p>What it reads goes to the company behind it. This stays on, on this device only, until you switch it off or sign out.</p>
          </div>
        </Reveal>
      )}
    </section>
  );
}
