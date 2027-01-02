import { redirect } from "next/navigation";
import { SampleRewind } from "@/components/rewind/sample-rewind";
import { HAS_BACKEND } from "@/lib/has-backend";

/** With accounts, Rewind is part of the dashboard, where the assistant and the menus are. */
export default function RewindPage() {
  if (HAS_BACKEND) redirect("/?view=rewind");
  return <SampleRewind />;
}
