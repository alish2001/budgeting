import type { Metadata } from "next";
import { NormalSample } from "@/components/play/normal-sample";

export const metadata: Metadata = { title: "Normal, an Oversight sample", robots: { index: false, follow: false } };

export default function Page() {
  return <NormalSample />;
}
