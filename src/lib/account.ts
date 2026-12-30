import { useSyncExternalStore } from "react";
import { forgetDevice, readOwner, setOwner, subscribeToOwner, type Person } from "@/lib/device";
import { forgetToken } from "@/lib/api";
import { finishSaving } from "@/lib/sync-status";

export type { Person } from "@/lib/device";

export const SHORTEST_PASSWORD = 10;

/** Who this browser's data belongs to. Known before the server has answered, so a name never pops in late. */
export function useOwner(): Person | null {
  return useSyncExternalStore(subscribeToOwner, readOwner, () => null);
}

type Answer<Body> = { ok: true; body: Body } | { ok: false; problem: string };

const UNREACHABLE = "Couldn’t reach the server. Try again.";
/** Where Better Auth's own words wouldn't help. */
const WORDS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don’t match.",
  USER_ALREADY_EXISTS: "There’s already an account with that email.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "There’s already an account with that email.",
  INVALID_PASSWORD: "That isn’t your current password.",
  INVALID_TOKEN: "That link has expired. Ask for a new one.",
  RESET_PASSWORD_DISABLED: "This site can’t send emails yet, so it can’t reset passwords.",
};

async function ask<Body = unknown>(path: string, body: object = {}): Promise<Answer<Body>> {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as (Body & { message?: string; code?: string }) | null;
  if (response?.ok) return { ok: true, body: answer as Body };
  return { ok: false, problem: WORDS[answer?.code ?? ""] ?? answer?.message ?? UNREACHABLE };
}

const toPerson = ({ id, name, email }: Person): Person => ({ id, name: name.trim() || email.split("@")[0], email });

/** Null when nobody is signed in. Fails when the server can't be reached. */
export async function fetchPerson(): Promise<Person | null> {
  // Neon's login remembers a session for five minutes, which would bring an old name back
  const response = await fetch("/api/auth/get-session?disableCookieCache=true");
  if (!response.ok) throw new Error(`Session: ${response.status}`);
  const session = (await response.json()) as { user?: Person } | null;
  return session?.user ? toPerson(session.user) : null;
}

export async function signIn(details: { email: string; password: string; name?: string }): Promise<Answer<Person>> {
  forgetToken();
  const answer = await ask<{ user: Person }>(details.name === undefined ? "sign-in/email" : "sign-up/email", details);
  return answer.ok ? { ok: true, body: toPerson(answer.body.user) } : answer;
}

/**
 * Saves what's left, ends the session and leaves nothing behind in this browser.
 * "unsaved" when something hasn't reached the account; `force` signs out regardless.
 */
export async function signOut({ force = false } = {}): Promise<"done" | "unsaved" | "unreachable"> {
  if (!force && !(await finishSaving())) return "unsaved";
  if (!(await ask("sign-out")).ok) return "unreachable";
  forgetToken();
  forgetDevice();
  // A fresh load, so nothing personal stays in memory either
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/");
  return "done";
}

/** Gives up a sign-in that hasn't touched this browser's data yet. */
export async function cancelSignIn(): Promise<void> {
  await ask("sign-out");
  forgetToken();
}

export async function rename(person: Person, name: string): Promise<Answer<unknown>> {
  const answer = await ask("update-user", { name });
  if (answer.ok) setOwner({ ...person, name });
  return answer;
}

/** Signs out every other device too: whoever changes a password may be locking someone out. */
export const changePassword = (currentPassword: string, newPassword: string) =>
  ask("change-password", { currentPassword, newPassword, revokeOtherSessions: true });

export const askForReset = (email: string) =>
  ask("request-password-reset", { email, redirectTo: `${window.location.origin}/sign-in?reset` });

export const resetPassword = (token: string, newPassword: string) => ask("reset-password", { token, newPassword });
