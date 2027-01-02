"use client";
import { HAS_BACKEND } from "@/lib/has-backend";

import { useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { Loader2 } from "lucide-react";
import { Avatar } from "@/components/account/avatar";
import { PeopleSection } from "@/components/assistant/people-section";
import { TextField } from "@/components/dashboard/form-fields";
import { BanksSection } from "@/components/dashboard/banks-section";
import { LunchMoneyConnection } from "@/components/dashboard/lunch-money-connection";
import { Reveal } from "@/components/dashboard/reveal";
import { Segmented } from "@/components/dashboard/segmented";
import type { DashboardDialog } from "@/components/dashboard/top-bar";
import { Button } from "@/components/ui/button";
import { changePassword, rename, SHORTEST_PASSWORD, useOwner, type Person } from "@/lib/account";
import { useDesignLanguage } from "@/lib/design-language-context";
import { useLunchMoneySync } from "@/lib/lunch-money-sync";
import { useSyncStatus } from "@/lib/sync-status";

interface SettingsViewProps {
  onOpen: (dialog: DashboardDialog) => void;
  onDownloadBackup: () => void;
  onSignOut: () => void;
}

const BUTTON_CLASS = "pointer-coarse:h-11";

/** Who you are, how it looks, and what's kept. Works without an account too. */
export function SettingsView({ onOpen, onDownloadBackup, onSignOut }: SettingsViewProps) {
  const person = useOwner();
  const status = useSyncStatus();
  const { connection } = useLunchMoneySync();
  const { theme, setTheme } = useTheme();
  const { designLanguage, setDesignLanguage } = useDesignLanguage();

  return (
    <div className="mx-auto max-w-2xl">
      <h2 className="sr-only">Settings</h2>
      {person ? <Profile key={person.id} person={person} /> : HAS_BACKEND && status !== "checking" && <Invitation />}

      <div className="mt-10 divide-y divide-border border-y border-border sm:mt-14">
        {person && status !== "signed-out" && <Password />}
        {person && status !== "signed-out" && <BanksSection />}
        {connection?.isSaved ? (
          <section aria-label="Lunch Money" className="grid gap-3 py-5">
            <h3 className="font-medium">Lunch Money</h3>
            <LunchMoneyConnection onImport={() => onOpen("lunch-money")} />
          </section>
        ) : (
          <Row
            title="Lunch Money"
            hint={
              person
                ? "Keeps balances, transactions and categories in sync"
                : "Sign in to keep it in sync"
            }
          >
            <Button variant="outline" className={BUTTON_CLASS} onClick={() => onOpen("lunch-money")}>
              {person ? "Add API key…" : "Import…"}
            </Button>
          </Row>
        )}
        {person && status !== "signed-out" && <PeopleSection key={person.id} />}
        <Row title="Appearance" hint="On this device">
          <Segmented
            label="Appearance"
            value={theme ?? "system"}
            onChange={setTheme}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "Auto" },
            ]}
          />
        </Row>
        <Row title="Style" hint="On this device">
          <Segmented
            label="Style"
            value={designLanguage}
            onChange={setDesignLanguage}
            options={[
              { value: "delight", label: "Delight" },
              { value: "cyberpunk", label: "Cyberpunk" },
            ]}
          />
        </Row>
        <Row title="Your data" hint="Plans and transactions, as a file">
          <Button variant="outline" className={BUTTON_CLASS} onClick={onDownloadBackup}>Download</Button>
          <Button variant="outline" className={BUTTON_CLASS} onClick={() => onOpen("import")}>Restore…</Button>
        </Row>
        <Row title="Start over" hint="Erase your plan, accounts and transactions">
          <Button variant="outline" className={BUTTON_CLASS} onClick={() => onOpen("start-over")}>Start over…</Button>
        </Row>
        {person && (
          <Row title="Sign out" hint="Your plan stays in your account and leaves this browser">
            <Button variant="outline" className={BUTTON_CLASS} onClick={onSignOut}>Sign out</Button>
          </Row>
        )}
      </div>
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
      <div className="min-w-0">
        <h3 className="font-medium">{title}</h3>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

function Invitation() {
  return (
    <section aria-label="Account">
      <p className="display-number text-[clamp(2.25rem,8vw,4rem)] font-semibold">Keep it everywhere.</p>
      <p className="mt-4 max-w-md text-muted-foreground">
        Everything works without an account and stays in this browser. Sign in to save it and pick it up on any device.
      </p>
      <div className="mt-6 flex gap-2">
        <Button asChild size="lg" className="rounded-full pointer-coarse:h-11">
          <Link href="/sign-in?new">Create account</Link>
        </Button>
        <Button asChild size="lg" variant="outline" className="rounded-full pointer-coarse:h-11">
          <Link href="/sign-in">Sign in</Link>
        </Button>
      </div>
    </section>
  );
}

/** The name is the heading: change it right there. */
function Profile({ person }: { person: Person }) {
  const [name, setName] = useState(person.name);
  const [state, setState] = useState<"still" | "busy" | "saved">("still");
  const [problem, setProblem] = useState("");
  const isChanged = name.trim() !== person.name;

  const save = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const next = name.trim();
    if (!next) return setName(person.name);
    if (!isChanged || state === "busy") return;
    setState("busy");
    setProblem("");
    const answer = await rename(person, next);
    setState(answer.ok ? "saved" : "still");
    if (!answer.ok) setProblem(answer.problem);
  };

  return (
    <section aria-label="Profile" className="flex items-center gap-4 sm:gap-6">
      <Avatar person={person} className="size-16 text-2xl sm:size-24 sm:text-4xl" />
      <form onSubmit={save} className="min-w-0 flex-1">
        <input
          aria-label="Your name"
          autoComplete="name"
          maxLength={80}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setState("still");
          }}
          onBlur={() => void save()}
          className="w-full rounded-none border-b-2 border-transparent bg-transparent text-[clamp(1.75rem,7vw,3.5rem)] font-semibold tracking-tight outline-none transition-colors hover:border-foreground/20 focus:border-foreground"
        />
        <p className="mt-1 flex min-h-5 gap-3 text-sm text-muted-foreground">
          <span className="truncate">{person.email}</span>
          <span role="status" className="shrink-0">
            {state === "busy" ? "Saving…" : state === "saved" ? "Saved" : ""}
          </span>
        </p>
        {problem && <p role="alert" className="mt-1 text-sm font-medium text-destructive">{problem}</p>}
      </form>
    </section>
  );
}

function Password() {
  const [isOpen, setIsOpen] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [problem, setProblem] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setProblem("");
    const answer = await changePassword(current, next);
    setIsBusy(false);
    if (!answer.ok) return setProblem(answer.problem);
    setCurrent("");
    setNext("");
    setIsOpen(false);
    setIsDone(true);
  };

  return (
    <div>
      <Row title="Password" hint={isDone ? "Changed. Other devices were signed out" : undefined}>
        <Button
          variant="outline"
          className={BUTTON_CLASS}
          aria-expanded={isOpen}
          onClick={() => {
            setIsOpen(!isOpen);
            setIsDone(false);
          }}
        >
          {isOpen ? "Cancel" : "Change…"}
        </Button>
      </Row>
      {isOpen && (
        <Reveal>
          <form onSubmit={submit} className="grid gap-3 pb-6 sm:grid-cols-2">
            <TextField label="Current password" type="password" autoComplete="current-password" required value={current} onChange={setCurrent} />
            <TextField label={`New password, at least ${SHORTEST_PASSWORD} characters`} type="password" autoComplete="new-password" required minLength={SHORTEST_PASSWORD} value={next} onChange={setNext} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-2">
              <Button type="submit" disabled={isBusy} className={BUTTON_CLASS}>
                {isBusy && <Loader2 aria-hidden className="animate-spin" />} Change password
              </Button>
              <p className="text-sm text-muted-foreground">Signs you out on your other devices.</p>
              {problem && <p role="alert" className="w-full text-sm font-medium text-destructive">{problem}</p>}
            </div>
          </form>
        </Reveal>
      )}
    </div>
  );
}
