import type { Metadata } from "next";
import { Wrapped } from "@/components/wrapped/wrapped";

export const metadata: Metadata = {
  title: "Your year - Oversight",
  description: "A year of spending, played back.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <Wrapped />;
}
