"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Signing in to a database of your own. Only shown when the site has one. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [isNew, setIsNew] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setProblem("");
    const response = await fetch(`/api/auth/${isNew ? "sign-up" : "sign-in"}/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password, ...(isNew ? { name: email.split("@")[0] } : {}) }),
    }).catch(() => null);
    setIsBusy(false);
    if (response?.ok) return onDone();
    const body = (await response?.json().catch(() => null)) as { message?: string } | null;
    setProblem(body?.message ?? "Couldn’t reach the server. Try again.");
  };

  return (
    <form onSubmit={submit} className="mx-auto flex min-h-[70svh] w-full max-w-sm flex-col justify-center gap-4 px-5">
      <h1 className="font-serif text-3xl">{isNew ? "Start keeping it" : "Welcome back"}</h1>
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" required minLength={10} autoComplete={isNew ? "new-password" : "current-password"}
          value={password} onChange={(event) => setPassword(event.target.value)} />
        {isNew && <p className="text-xs text-muted-foreground">At least 10 characters.</p>}
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <Button type="submit" size="lg" disabled={isBusy}>{isNew ? "Create account" : "Sign in"}</Button>
      <Button type="button" variant="ghost" onClick={() => { setIsNew(!isNew); setProblem(""); }}>
        {isNew ? "I have an account" : "I’m new here"}
      </Button>
    </form>
  );
}
