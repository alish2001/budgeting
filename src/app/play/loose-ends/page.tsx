import type { Metadata } from "next";
import { LooseEndsSample } from "@/components/play/loose-ends-sample";

export const metadata: Metadata = { title: "Loose ends, an Oversight sample", robots: { index: false, follow: false } };

export default function Page() {
  return <LooseEndsSample />;
}
