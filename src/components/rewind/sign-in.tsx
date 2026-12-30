"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { DissolveText } from "@/components/dashboard/dissolve-text";
import { getTintColor } from "@/components/dashboard/lab-visuals";
import { SimulationField, type Bend } from "@/components/dashboard/simulation-field";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getStartTint } from "@/lib/lab-colors";

const SHORTEST_PASSWORD = 10;

// The same paths as Lab's, bending the other way for someone new
const BACK: Bend = { gap: -0.75, split: 0.12 };
const NEW: Bend = { gap: 0.6, split: 0.12 };

function Field({ id, label, hint, ...props }: React.ComponentProps<"input"> & { id: string; label: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
        <label htmlFor={id}>{label}</label>
        {hint && <span id={`${id}-hint`} className="truncate text-xs">{hint}</span>}
      </div>
      <input
        id={id}
        name={id}
        required
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-12 w-full rounded-none border-b-2 border-foreground/20 bg-transparent text-xl font-medium outline-none transition-colors duration-150 hover:border-foreground/40 focus:border-[var(--lab-color)] autofill:shadow-[inset_0_0_0_4rem_var(--background)] autofill:[-webkit-text-fill-color:var(--foreground)] squat:h-10 md:h-14 md:text-2xl"
        {...props}
      />
    </div>
  );
}

/** Signing in to a database of your own. Only shown when the site has one. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const { designLanguage } = useDesignLanguage();
  const [isNew, setIsNew] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  // Only where it doesn't bring up a keyboard over the page
  useEffect(() => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) emailRef.current?.focus();
  }, []);

  // The paths close in as the page gets to know who's there
  const known = (/\S@\S+\.\S/.test(email) ? 0.4 : 0) + 0.4 * Math.min(1, password.length / SHORTEST_PASSWORD);
  const color = getTintColor(getStartTint(isNew ? 1 : 0), designLanguage);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true);
    setProblem("");
    const response = await fetch(`/api/auth/${isNew ? "sign-up" : "sign-in"}/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password, ...(isNew ? { name: email.split("@")[0] } : {}) }),
    }).catch(() => null);
    if (response?.ok) return onDone();
    setIsBusy(false);
    const body = (await response?.json().catch(() => null)) as { message?: string } | null;
    setProblem(body?.message ?? "Couldn’t reach the server. Try again.");
  };

  return (
    <main
      className="lab-color flex min-h-[calc(100svh-4rem)] flex-col overflow-x-clip pb-[max(1.25rem,env(safe-area-inset-bottom))] md:pb-10 snug:pb-2 squat:pb-4"
      style={{ "--lab-color": color } as React.CSSProperties}
    >
      <div className="relative min-h-60 flex-1 pt-[clamp(1rem,6svh,4rem)] snug:min-h-48 snug:pt-0 squat:min-h-36 squat:pt-0">
        <SimulationField
          bend={isNew ? NEW : BACK}
          certainty={isBusy ? 1 : 0.2 + known}
          color={color}
          className="absolute inset-0 size-full text-foreground"
        />
        <h1
          aria-label={isNew ? "Welcome in" : "Welcome back"}
          className="display-number relative mx-auto max-w-5xl px-5 sm:px-8 text-[clamp(3.5rem,min(19vw,15svh),10rem)] font-semibold squat:text-[3.25rem]"
        >
          <span aria-hidden="true">Welcome</span>
          <DissolveText text={isNew ? "in." : "back."} color={color} className="h-[1.15em]" />
        </h1>
      </div>

      <form onSubmit={submit} className="relative mx-auto w-full max-w-5xl px-5 sm:px-8">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 sm:gap-x-8 md:beside:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:beside:items-end lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end squat:gap-y-3">
          <Field
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            ref={emailRef}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Field
            id="password"
            label="Password"
            hint={isNew ? "At least 10 characters" : undefined}
            type="password"
            autoComplete={isNew ? "new-password" : "current-password"}
            minLength={SHORTEST_PASSWORD}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="submit"
            disabled={isBusy}
            className="group flex h-14 min-w-56 touch-manipulation items-center justify-center gap-2 rounded-full bg-foreground px-8 text-base font-semibold text-background outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:col-span-2 md:beside:col-span-1 lg:col-span-1 md:h-16 md:text-lg squat:h-12"
          >
            {isNew ? "Create account" : "Sign in"}
            {isBusy ? (
              <Loader2 aria-hidden className="size-5 animate-spin" />
            ) : (
              <ArrowRight aria-hidden className="size-5 transition-transform duration-150 group-hover:translate-x-1" />
            )}
          </button>
        </div>
        <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-x-6 squat:mt-1">
          <p className="text-sm text-muted-foreground">
            {isNew ? "Been here before?" : "First time?"}
            <button
              type="button"
              onClick={() => {
                setIsNew(!isNew);
                setProblem("");
              }}
              className="ml-1 h-11 touch-manipulation rounded-md px-1 font-medium text-foreground underline decoration-foreground/30 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {isNew ? "I have an account" : "I’m new here"}
            </button>
          </p>
          {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
        </div>
      </form>
    </main>
  );
}
