import type { Metadata } from "next";
import { SortSample } from "@/components/play/sort-sample";

export const metadata: Metadata = { title: "Sort, an Oversight sample", robots: { index: false, follow: false } };

export default function Page() {
  return <SortSample />;
}
