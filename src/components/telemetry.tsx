"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { redactBudgetFromUrl } from "@/lib/budget-serialization";

/** Page analytics, with any shared plan removed from the reported URL. */
export function Telemetry() {
  return (
    <>
      <Analytics beforeSend={(event) => ({ ...event, url: redactBudgetFromUrl(event.url) })} />
      <SpeedInsights beforeSend={(event) => ({ ...event, url: redactBudgetFromUrl(event.url) })} />
    </>
  );
}
