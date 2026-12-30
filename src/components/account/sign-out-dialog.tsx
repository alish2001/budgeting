"use client";

import { useState } from "react";
import { SHEET_CLASS } from "@/components/dashboard/form-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { signOut } from "@/lib/account";
import { hasUnsaved } from "@/lib/device";

interface SignOutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Only comes up when signing out would lose something, or didn't work. */
export function SignOutDialog({ open, onOpenChange }: SignOutDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <SignOutQuestion onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SignOutQuestion({ onCancel }: { onCancel: () => void }) {
  const [isUnsaved, setIsUnsaved] = useState(hasUnsaved);
  const [isBusy, setIsBusy] = useState(false);
  const [isUnreachable, setIsUnreachable] = useState(false);

  const leave = async (force: boolean) => {
    setIsBusy(true);
    setIsUnreachable(false);
    const result = await signOut({ force });
    // Stays busy while the page reloads
    if (result === "done") return;
    setIsBusy(false);
    setIsUnsaved(result === "unsaved" || hasUnsaved());
    setIsUnreachable(result === "unreachable");
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isUnsaved ? "Some changes aren’t saved yet" : "Sign out of this browser?"}</DialogTitle>
        <DialogDescription>
          {isUnsaved
            ? "They haven’t reached your account. Signing out now would lose them."
            : "Your plan is safe in your account."}
        </DialogDescription>
      </DialogHeader>
      {isUnreachable && (
        <p role="alert" className="text-sm font-medium text-destructive">
          Couldn’t reach the server, so you’re still signed in. Try again when you’re online.
        </p>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onCancel} className="pointer-coarse:h-11">Stay signed in</Button>
        {isUnsaved && (
          <Button variant="outline" onClick={() => void leave(true)} disabled={isBusy} className="pointer-coarse:h-11">
            Sign out anyway
          </Button>
        )}
        <Button onClick={() => void leave(false)} disabled={isBusy} className="pointer-coarse:h-11">
          {isUnsaved ? "Save and sign out" : "Sign out"}
        </Button>
      </DialogFooter>
    </>
  );
}
