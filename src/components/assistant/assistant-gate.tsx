"use client";

import { useEffect, useState } from "react";
import { Assistant } from "@/components/assistant/assistant";
import type { ModelOption } from "@/components/assistant/composer";
import { callApi } from "@/lib/api";

export interface AssistantAccess {
  isOn: boolean;
  canManage: boolean;
  isSetUp: boolean;
  models: ModelOption[];
  /** Whether there's something to listen with, and something to talk with. */
  canHear: boolean;
  canTalk: boolean;
}

/** Shows up only for people it's switched on for. The server checks again with every message. */
export function AssistantGate() {
  const [access, setAccess] = useState<AssistantAccess | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void callApi("/api/assistant")
      .then(async (response) => {
        if (response.ok && isCurrent) setAccess((await response.json()) as AssistantAccess);
      })
      // Offline: the rest of the site works without it
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, []);
  return access?.isOn ? <Assistant models={access.models} canHear={access.canHear} canTalk={access.canTalk} /> : null;
}
