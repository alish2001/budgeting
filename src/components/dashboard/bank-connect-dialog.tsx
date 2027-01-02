"use client";

import { useEffect, useRef, useState } from "react";
import { EyeOff, Landmark, LoaderCircle, ReceiptText } from "lucide-react";
import { SelectField, SHEET_CLASS } from "@/components/dashboard/form-fields";
import { Money } from "@/components/dashboard/money";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BankAccount, BankFailure, BankReview, Place } from "@/lib/banks";
import { BankProblem, connectBank, openPlaid, placeAccounts, readBanks, requestBankSync, reviewBank, useBanksSync } from "@/lib/banks-sync";
import { formatMoney } from "@/lib/utils";

const PROBLEMS: Record<BankFailure, string> = {
  "sign-in": "Your bank wants you to sign in again first. You can do that in Settings.",
  gone: "That connection has ended. Connect the bank again.",
  unreachable: "Couldn’t reach your bank. Check your connection, then try again.",
  busy: "Too many requests right now. Try again in a minute.",
  failed: "Something went wrong, so nothing was connected. Try again in a bit.",
  full: "There’s no room for another bank right now.",
  twice: "These accounts are connected already.",
};
const problemOf = (error: unknown) => PROBLEMS[error instanceof BankProblem ? error.reason : "failed"];

type Stage =
  | { name: "start"; problem?: string }
  | { name: "busy"; about: string }
  /** Plaid's own window is open. Ours has to be out of its way, as it holds on to the keyboard. */
  | { name: "away" }
  | { name: "review"; review: BankReview }
  | { name: "unread"; id: string; problem: string };

interface BankConnectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A bank that's connected already: to go through its accounts, or to sign in to it again. */
  bankId: string | null;
}

export function BankConnectDialog({ open, onOpenChange, bankId }: BankConnectDialogProps) {
  // Each opening starts afresh
  return open ? <BankConnect key={bankId ?? "new"} bankId={bankId} onClose={() => onOpenChange(false)} /> : null;
}

function BankConnect({ bankId, onClose }: { bankId: string | null; onClose: () => void }) {
  const { state } = useBanksSync();
  const bank = state?.banks.find(({ id }) => id === bankId);
  const [stage, setStage] = useState<Stage>(() => (bankId ? { name: "busy", about: "Reading your accounts…" } : { name: "start" }));
  const hasStarted = useRef(false);

  const look = async (id: string) => {
    setStage({ name: "busy", about: "Reading your accounts…" });
    try {
      setStage({ name: "review", review: await reviewBank(id) });
    } catch (error) {
      setStage({ name: "unread", id, problem: problemOf(error) });
    }
  };

  const connect = async () => {
    setStage({ name: "busy", about: "Opening your banks…" });
    try {
      const done = await openPlaid(null, () => setStage({ name: "away" }));
      if (!done) return setStage({ name: "start" });
      setStage({ name: "busy", about: "Connecting…" });
      const { id, review } = await connectBank(done);
      void readBanks().catch(() => undefined);
      if (review) setStage({ name: "review", review });
      else await look(id);
    } catch (error) {
      setStage({ name: "start", problem: problemOf(error) });
    }
  };

  const signInAgain = async (id: string) => {
    setStage({ name: "busy", about: "Opening your bank…" });
    try {
      if (await openPlaid(id, () => setStage({ name: "away" }))) requestBankSync();
      onClose();
    } catch (error) {
      setStage({ name: "start", problem: problemOf(error) });
    }
  };

  useEffect(() => {
    if (!bankId || hasStarted.current) return;
    hasStarted.current = true;
    const begin = window.setTimeout(() => void (bank?.problem === "sign-in" ? signInAgain(bankId) : look(bankId)), 0);
    return () => {
      window.clearTimeout(begin);
      hasStarted.current = false;
    };
    // Once, for the bank it was opened for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = stage.name === "review" ? stage.review.name : bank ? bank.name : "Connect a bank";
  // Gone at once rather than faded out, or a click in Plaid's window counts as one outside of ours and closes it
  if (stage.name === "away") return null;
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {stage.name === "review" && bank && !bank.isWaiting
              ? "Change which of your accounts here each one is."
              : stage.name === "review"
              ? "Nothing comes in until you’ve looked these over."
              : "Balances and transactions come in by themselves from then on."}
          </DialogDescription>
        </DialogHeader>
        {stage.name === "busy" && (
          <p role="status" className="flex h-32 items-center justify-center gap-3 text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> {stage.about}
          </p>
        )}
        {stage.name === "unread" && (
          <div className="grid gap-4">
            <p role="alert" className="text-sm text-negative">{stage.problem}</p>
            <Button className="justify-self-end pointer-coarse:h-11" onClick={() => void look(stage.id)}>Try again</Button>
          </div>
        )}
        {stage.name === "start" && <Start problem={stage.problem} onConnect={() => void connect()} />}
        {stage.name === "review" && <Review review={stage.review} isFirst={!bank || bank.isWaiting} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

const PROMISES = [
  { icon: Landmark, text: "You sign in to your bank in a window from Plaid. Oversight never sees your password." },
  { icon: ReceiptText, text: "Only balances and transactions are read. No money can be moved." },
  { icon: EyeOff, text: "You choose which accounts come in, and can disconnect at any time." },
];

function Start({ problem, onConnect }: { problem?: string; onConnect: () => void }) {
  const { state } = useBanksSync();
  const isFull = state?.left === 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <ul className="grid gap-4 border-y border-border py-5 text-sm">
        {PROMISES.map(({ icon: Icon, text }) => (
          <li key={text} className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> {text}
          </li>
        ))}
      </ul>
      {state?.isTest && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          These banks are made up, for trying it out. Pick any, then sign in with <code>user_good</code> and <code>pass_good</code>.
        </p>
      )}
      <p role="alert" className="text-sm text-negative empty:hidden">{problem}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
          {isFull
            ? "No more banks can be connected right now."
            : state?.left != null && `You can connect ${state.left} more. `}
          {!isFull && (
            <>
              Plaid has its own{" "}
              <a className="underline underline-offset-4 hover:text-foreground" href="https://plaid.com/legal/#end-user-privacy-policy" target="_blank" rel="noopener noreferrer">
                privacy policy
              </a>.
            </>
          )}
        </p>
        <Button className="pointer-coarse:h-11" disabled={isFull} onClick={onConnect}>Choose your bank</Button>
      </div>
    </div>
  );
}

function Review({ review, isFirst, onClose }: { review: BankReview; isFirst: boolean; onClose: () => void }) {
  const [places, setPlaces] = useState<Record<string, Place>>(() => Object.fromEntries(review.accounts.map(({ id, place }) => [id, place])));
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const isChanged = review.accounts.some(({ id, place }) => places[id] !== place);
  const isNothing = review.accounts.every(({ id }) => places[id] === "skip");

  const submit = async () => {
    setIsBusy(true);
    setProblem("");
    try {
      await placeAccounts(review.id, places);
      requestBankSync();
      onClose();
    } catch (error) {
      setIsBusy(false);
      setProblem(problemOf(error));
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ul className="-mx-2 max-h-[min(24rem,48dvh)] divide-y divide-border overflow-y-auto overscroll-contain border-y border-border px-2">
        {review.accounts.map((account) => (
          <AccountRow
            key={account.id}
            account={account}
            // The bank is in the title already
            name={account.name.startsWith(`${review.name} `) ? account.name.slice(review.name.length + 1) : account.name}
            place={places[account.id]}
            isFirst={isFirst}
            // One that another account here is taken to be already isn't on offer
            here={review.here.filter(({ id, side, isOwn }) =>
              side === account.side && (!isOwn || id === account.place) && !Object.entries(places).some(([other, place]) => other !== account.id && place === id))}
            onChange={(place) => setPlaces((current) => ({ ...current, [account.id]: place }))}
          />
        ))}
      </ul>
      <p role="alert" className="text-sm text-negative empty:hidden">{problem}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>{isFirst ? "Later" : "Cancel"}</Button>
        <Button className="pointer-coarse:h-11" disabled={isBusy || (isFirst ? isNothing : !isChanged)} onClick={() => void submit()}>
          {isBusy && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden />} {isFirst ? "Bring them in" : "Save"}
        </Button>
      </div>
    </div>
  );
}

interface AccountRowProps {
  account: BankAccount;
  name: string;
  place: Place;
  isFirst: boolean;
  here: BankReview["here"];
  onChange: (place: Place) => void;
}

function AccountRow({ account, name, place, isFirst, here, onChange }: AccountRowProps) {
  const isSame = here.some(({ id, isOwn }) => id === place && !isOwn);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-2 py-4">
      <div className="flex items-baseline justify-between gap-4">
        <p className="min-w-0 truncate font-medium">
          {name} {account.mask && <span className="font-normal text-muted-foreground">{account.mask}</span>}
        </p>
        {account.value !== null && (
          <p className="shrink-0 tabular-nums">
            {account.currency === "CAD" ? <Money value={account.value} /> : `${formatMoney(account.value)} ${account.currency}`}
          </p>
        )}
      </div>
      <SelectField label="In Oversight" aria-label={`${name} in Oversight`} value={place} onChange={onChange}>
        {!here.some(({ isOwn }) => isOwn) && <option value="new">Add as a new account</option>}
        {here.map((other) => <option key={other.id} value={other.id}>{other.isOwn ? "An account of its own" : `Same as ${other.name}`}</option>)}
        <option value="skip">Leave out</option>
      </SelectField>
      {isSame && <p className="text-xs text-muted-foreground">Here already, so it and its transactions count once.</p>}
      {place === "skip" && account.place !== "skip" && !isFirst && <p className="text-xs text-muted-foreground">Nothing new comes in. What it brought stays.</p>}
    </li>
  );
}
