"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Link as LinkIcon, Lock, MessageSquareText, Receipt, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import { encodeBudget, generateShareUrl } from "@/lib/budget-serialization";
import { describePlan } from "@/lib/plan-summary";
import { usePeriod } from "@/lib/url-state";

type Copied = "link" | "text" | "code";

interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShareDialog({ open, onOpenChange }: ShareDialogProps) {
  const { state, spending } = useBudget();
  const period = usePeriod();
  const [copied, setCopied] = useState<Copied | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const { url, code } = useMemo(
    () => (open ? { url: generateShareUrl(state), code: encodeBudget(state) } : { url: "", code: "" }),
    [open, state],
  );
  const summary = describePlan(state, period);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async (kind: Copied, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFailed(false);
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 2000);
    } catch {
      setCopyFailed(true);
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: state.name ?? "My plan", text: summary.split("\n")[0], url });
    } catch {
      // Closing the system share sheet rejects too; nothing went wrong.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0 grid-cols-[minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle>Share your plan</DialogTitle>
          <DialogDescription>
            They’ll see what comes in, what you spend it on, and what’s left. They can also make a copy.
          </DialogDescription>
        </DialogHeader>

        <pre className="whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/50 p-4 font-sans text-sm leading-6 tabular-nums">
          {summary}
        </pre>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button className="h-11" onClick={() => copy("link", url)}>
            {copied === "link" ? <Check /> : <LinkIcon />}
            {copied === "link" ? "Link copied" : "Copy link"}
          </Button>
          <Button variant="outline" className="h-11" onClick={() => copy("text", summary)}>
            {copied === "text" ? <Check /> : <MessageSquareText />}
            {copied === "text" ? "Text copied" : "Copy as text"}
          </Button>
          {canShare && (
            <Button variant="outline" className="h-11 sm:col-span-2" onClick={share}>
              <Share /> Share to…
            </Button>
          )}
        </div>

        <p aria-live="polite" className="empty:hidden text-sm text-negative">
          {copyFailed ? "The browser blocked copying. Select the code below and copy it instead." : ""}
        </p>

        {spending.transactions.length > 0 && (
          <div className="flex items-center gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm">
            <Receipt className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <p>Your transactions aren’t shared. Only the plan is.</p>
          </div>
        )}

        <div className="flex gap-2.5 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <p>
            The link holds the plan itself, in a part of the address that is never sent to our server.
            Anyone with the link can read the amounts. Your net worth isn’t included.
          </p>
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            Use a code instead
          </summary>
          <div className="mt-2 flex gap-2">
            <input
              readOnly
              name="budget-code"
              value={code}
              aria-label="Budget code"
              onFocus={(event) => event.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-muted/50 px-3 font-mono text-base outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
            />
            <Button
              variant="outline"
              size="icon"
              className="size-10"
              onClick={() => copy("code", code)}
              aria-label={copied === "code" ? "Code copied" : "Copy code"}
            >
              {copied === "code" ? <Check /> : <Copy />}
            </Button>
          </div>
        </details>
      </DialogContent>
    </Dialog>
  );
}
