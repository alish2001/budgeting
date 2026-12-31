"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SHORTCUTS: [string, string[]][] = [
  ["Command menu, or do a sum", ["⌘", "K"]],
  ["Add items or purchases", ["N"]],
  ["Overview, Plan, Flow, Future, Lab", ["1", "2", "3", "4", "5"]],
  ["Move between rows", ["↑", "↓"]],
  ["Edit row", ["↵"]],
  ["Remove row", ["⌫"]],
  ["Undo", ["⌘", "Z"]],
  ["Redo", ["⇧", "⌘", "Z"]],
  ["Month or year", ["M"]],
  ["Share", ["S"]],
  ["Targets", ["T"]],
  ["Light or dark", ["D"]],
  ["This list", ["?"]],
];

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>On Windows and Linux, use Ctrl for ⌘.</DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-border text-sm">
          {SHORTCUTS.map(([action, keys]) => (
            <div key={action} className="flex h-10 items-center justify-between gap-4">
              <dt>{action}</dt>
              <dd className="flex gap-1">
                {keys.map((key) => (
                  <kbd
                    key={key}
                    className="flex h-6 min-w-6 items-center justify-center rounded border border-border bg-muted px-1.5 font-sans text-xs text-muted-foreground"
                  >
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
