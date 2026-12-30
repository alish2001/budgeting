"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { SignIn, SignInHeader } from "@/components/account/sign-in";
import { fetchPerson } from "@/lib/account";
import { HAS_BACKEND } from "@/lib/has-backend";

/** Pages a sign-in may lead to. Anything else in the address is ignored. */
const PLACES = ["/", "/rewind", "/wrapped"];

const emptySubscribe = () => () => {};

function SignInHere() {
  const [{ next, startAs, resetToken }] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const asked = query.get("next") ?? "/";
    return {
      next: PLACES.includes(asked) ? asked : "/",
      startAs: query.has("new") ? ("new" as const) : ("back" as const),
      resetToken: query.get("token"),
    };
  });
  const router = useRouter();

  useEffect(() => {
    // Keep a one-time token out of the address bar and history
    if (resetToken) return window.history.replaceState(null, "", "/sign-in");
    fetchPerson().then((person) => person && router.replace(next), () => {});
  }, [next, resetToken, router]);

  // Loads the app afresh, so nothing still in memory from before can be saved into this account
  return <SignIn startAs={startAs} resetToken={resetToken} onDone={() => window.location.assign(next)} />;
}

export default function SignInPage() {
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const router = useRouter();

  useEffect(() => {
    if (!HAS_BACKEND) router.replace("/");
  }, [router]);

  if (!HAS_BACKEND) return null;
  return (
    <MotionConfig reducedMotion="user">
      <SignInHeader />
      {isHydrated && <SignInHere />}
    </MotionConfig>
  );
}
