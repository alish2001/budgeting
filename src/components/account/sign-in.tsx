"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff, Loader2 } from "lucide-react";
import { DissolveText } from "@/components/dashboard/dissolve-text";
import { getTintColor } from "@/components/dashboard/lab-visuals";
import { SimulationField, type Bend } from "@/components/dashboard/simulation-field";
import { askForReset, cancelSignIn, resetPassword, SHORTEST_PASSWORD, signIn, type Person } from "@/lib/account";
import { readStoredPlanHasData } from "@/lib/budget-context";
import { useDesignLanguage } from "@/lib/design-language-context";
import { GUEST_KEY, forgetDevice, hasUnsaved, readOwner, setOwner } from "@/lib/device";
import { getStartTint } from "@/lib/lab-colors";
import { cn } from "@/lib/utils";

// The same paths as Lab's, bending the other way for someone new
const BACK: Bend = { gap: -0.75, split: 0.12 };
const NEW: Bend = { gap: 0.6, split: 0.12 };

function Field({ id, label, hint, type, ...props }: React.ComponentProps<"input"> & { id: string; label: string; hint?: string }) {
  const [isShown, setIsShown] = useState(false);
  const isPassword = type === "password";
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
        <label htmlFor={id}>{label}</label>
        {hint && <span id={`${id}-hint`} className="truncate text-xs">{hint}</span>}
      </div>
      <div className="relative">
      <input
        id={id}
        name={id}
        type={isPassword && isShown ? "text" : type}
        required
        data-secret={isPassword}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-12 w-full rounded-none border-b-2 border-foreground/20 bg-transparent text-xl font-medium outline-none transition-colors duration-150 hover:border-foreground/40 focus:border-[var(--lab-color)] autofill:shadow-[inset_0_0_0_4rem_var(--background)] autofill:[-webkit-text-fill-color:var(--foreground)] squat:h-10 md:h-14 md:text-2xl data-[secret=true]:pr-10"
        {...props}
      />
      {isPassword && (
        <button
          type="button"
          onClick={() => setIsShown(!isShown)}
          aria-label={isShown ? "Hide what you typed" : "Show what you typed"}
          className="absolute inset-y-0 -right-2 flex w-11 touch-manipulation items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isShown ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}
        </button>
      )}
      </div>
    </div>
  );
}

type Mode = "back" | "new" | "forgot" | "reset";

const MODES: Record<Mode, { word: string; heading: string; action: string }> = {
  back: { word: "back.", heading: "Welcome back", action: "Sign in" },
  new: { word: "in.", heading: "Welcome in", action: "Create account" },
  forgot: { word: "back.", heading: "Reset your password", action: "Email me a link" },
  reset: { word: "back.", heading: "Choose a new password", action: "Save and sign in" },
};

interface SignInProps {
  startAs: "back" | "new";
  /** From the link in a reset email. */
  resetToken: string | null;
  onDone: () => void;
}

/** The way into an account. Only there when the site has a database. */
export function SignIn({ startAs, resetToken, onDone }: SignInProps) {
  const { designLanguage } = useDesignLanguage();
  const [mode, setMode] = useState<Mode>(resetToken ? "reset" : startAs);
  const [name, setName] = useState("");
  // Someone whose session ran out only has their password left to type
  const [owner] = useState(readOwner);
  const [email, setEmail] = useState(resetToken ? "" : (owner?.email ?? ""));
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  /** Signed in, but this browser still holds someone else's unsaved changes. */
  const [newcomer, setNewcomer] = useState<Person | null>(null);
  const [bringsPlan] = useState(() => !owner && readStoredPlanHasData());
  const formRef = useRef<HTMLFormElement>(null);

  // Only where it doesn't bring up a keyboard over the page
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const inputs = [...(formRef.current?.querySelectorAll("input") ?? [])];
    (inputs.find((input) => !input.value) ?? inputs[0])?.focus();
  }, [mode]);

  const isNew = mode === "new";
  const { word, heading, action } = MODES[mode];
  const picksPassword = isNew || mode === "reset";
  // The paths close in as the page gets to know who's there
  const known = (/\S@\S+\.\S/.test(email) ? 0.4 : 0) + 0.4 * Math.min(1, password.length / SHORTEST_PASSWORD);
  const color = getTintColor(getStartTint(isNew ? 1 : 0), designLanguage);

  const go = (next: Mode) => {
    setMode(next);
    setProblem("");
    setNote("");
    setPassword("");
  };

  const enter = (person: Person) => {
    // Never let one person's data into another's account
    if (owner && owner.id !== person.id) forgetDevice();
    if (!owner || owner.id !== person.id) localStorage.setItem(GUEST_KEY, person.id);
    setOwner(person);
    onDone();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true);
    setProblem("");
    setNote("");
    if (mode === "forgot") {
      const answer = await askForReset(email);
      setIsBusy(false);
      if (answer.ok) setNote(`If ${email} has an account, a link is on its way.`);
      else setProblem(answer.problem);
      return;
    }
    if (mode === "reset") {
      const answer = await resetPassword(resetToken ?? "", password);
      setIsBusy(false);
      if (!answer.ok) return setProblem(answer.problem);
      go("back");
      return setNote("Password changed. Sign in with the new one.");
    }
    const answer = await signIn({ email, password, ...(isNew ? { name: name.trim() } : {}) });
    if (!answer.ok) {
      setIsBusy(false);
      return setProblem(answer.problem);
    }
    if (owner && owner.id !== answer.body.id && hasUnsaved()) {
      setIsBusy(false);
      return setNewcomer(answer.body);
    }
    enter(answer.body);
  };

  return (
    <main
      className="lab-color flex min-h-[calc(100svh-4rem)] flex-col overflow-x-clip pb-[max(1.25rem,env(safe-area-inset-bottom))] md:pb-10 snug:pb-2 squat:pb-4"
      style={{ "--lab-color": color } as React.CSSProperties}
    >
      <div className="relative min-h-52 flex-1 pt-[clamp(1rem,6svh,4rem)] snug:min-h-40 snug:pt-0 squat:min-h-32 squat:pt-0">
        <SimulationField
          bend={isNew ? NEW : BACK}
          certainty={isBusy ? 1 : 0.2 + known}
          color={color}
          className="absolute inset-0 size-full text-foreground"
        />
        <h1
          aria-label={heading}
          className="display-number relative mx-auto max-w-5xl px-5 sm:px-8 text-[clamp(3.5rem,min(19vw,15svh),10rem)] font-semibold squat:text-[3.25rem]"
        >
          <span aria-hidden="true">Welcome</span>
          <DissolveText text={word} color={color} className="h-[1.15em]" />
        </h1>
      </div>

      {newcomer && owner ? (
        <section aria-label="Someone else’s changes" className="relative mx-auto w-full max-w-5xl px-5 sm:px-8">
          <p className="max-w-2xl text-xl font-medium">
            {owner.email} has changes in this browser that aren’t saved to their account. Continuing as {newcomer.email} removes them.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" className={SUBMIT_CLASS} onClick={() => enter(newcomer)}>Continue</button>
            <button
              type="button"
              className={SECOND_CLASS}
              onClick={() => {
                void cancelSignIn();
                setNewcomer(null);
                setEmail(owner.email);
                go("back");
              }}
            >
              Sign in as {owner.email} instead
            </button>
          </div>
        </section>
      ) : (
        <form ref={formRef} onSubmit={submit} className="relative mx-auto w-full max-w-5xl px-5 sm:px-8">
          {(mode === "forgot" || mode === "reset") && <h2 className="mb-5 text-xl font-medium squat:mb-2">{heading}</h2>}
          <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-5 sm:gap-x-8 squat:gap-y-3 lg:items-end", COLUMNS[mode])}>
            {isNew && (
              <Field id="name" label="Name" autoComplete="name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            )}
            {mode !== "reset" && (
              <Field
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
            {mode !== "forgot" && (
              <Field
                // A fresh field, so a password shown on purpose isn't shown in the next step too
                key={mode}
                id="password"
                label="Password"
                hint={picksPassword ? `At least ${SHORTEST_PASSWORD} characters` : undefined}
                type="password"
                autoComplete={picksPassword ? "new-password" : "current-password"}
                minLength={picksPassword ? SHORTEST_PASSWORD : undefined}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
            <button type="submit" disabled={isBusy} className={SUBMIT_CLASS}>
              {action}
              {isBusy ? (
                <Loader2 aria-hidden className="size-5 animate-spin" />
              ) : (
                <ArrowRight aria-hidden className="size-5 transition-transform duration-150 group-hover:translate-x-1" />
              )}
            </button>
          </div>
          <div aria-live="polite" className="mt-3 text-sm font-medium empty:hidden squat:mt-1">
            {problem ? <p role="alert" className="text-destructive">{problem}</p> : note ? <p>{note}</p> : null}
          </div>
          <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-x-6 text-sm text-muted-foreground squat:mt-1">
            <p>
              {isNew ? "Been here before?" : mode === "back" ? "First time?" : "Remembered it?"}
              <button type="button" onClick={() => go(mode === "back" ? "new" : "back")} className={cn(LINK_CLASS, "ml-1")}>
                {mode === "back" ? "I’m new here" : "I have an account"}
              </button>
            </p>
            {mode === "back" && (
              <button type="button" onClick={() => go("forgot")} className={LINK_CLASS}>Forgot password?</button>
            )}
            {!isNew && bringsPlan && <p>If your account has a plan, it replaces the one in this browser.</p>}
            {isNew && <p>{bringsPlan ? "The plan in this browser comes with you." : "Saves your plan and keeps it on every device."}</p>}
          </div>
        </form>
      )}
    </main>
  );
}

/** What sits above the page: the way back, since nobody has to sign in. */
export function SignInHeader() {
  return (
    <header className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5 sm:px-8">
      <Link href="/" className="delight-serif-display text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Oversight
      </Link>
      <Link href="/" className={cn(LINK_CLASS, "flex items-center text-sm no-underline hover:underline")}>Continue without an account</Link>
    </header>
  );
}

const SUBMIT_CLASS =
  "group flex h-14 min-w-56 touch-manipulation items-center justify-center gap-2 rounded-full bg-foreground px-8 text-base font-semibold text-background outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:h-16 md:text-lg squat:h-12";
const SECOND_CLASS =
  "h-14 touch-manipulation rounded-full px-6 font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:h-16 squat:h-12";
const LINK_CLASS =
  "h-11 touch-manipulation rounded-md px-1 font-medium text-foreground underline decoration-foreground/30 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** Fields side by side where there's room, the button beside them on a wide screen. */
const TWO = "sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:max-lg:[&>button]:col-span-2";
const ONE = "sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end";
const COLUMNS: Record<Mode, string> = {
  back: `${TWO} md:beside:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:beside:items-end md:beside:[&>button]:col-span-1`,
  new: "sm:grid-cols-2 sm:items-end lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]",
  forgot: ONE,
  reset: ONE,
};
