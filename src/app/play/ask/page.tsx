import type { Metadata } from "next";
import { AskSample } from "@/components/play/ask-sample";

export const metadata: Metadata = { title: "Ask, an Oversight sample", robots: { index: false, follow: false } };

export default function Page() {
  return <AskSample />;
}
