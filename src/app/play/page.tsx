import type { Metadata } from "next";
import { PlayIndex } from "@/components/play/index-page";

export const metadata: Metadata = { title: "Oversight samples", robots: { index: false, follow: false } };

export default function Page() {
  return <PlayIndex />;
}
