"use client";

import { AddDialog } from "@/components/dashboard/add-dialog";
import { ImportDialog } from "@/components/dashboard/import-dialog";
import { PlansDialog } from "@/components/dashboard/plans-dialog";
import { ShareDialog } from "@/components/dashboard/share-dialog";
import { ShortcutsDialog } from "@/components/dashboard/shortcuts-dialog";
import { TargetsDialog } from "@/components/dashboard/targets-dialog";
import type { DashboardDialog } from "@/components/dashboard/top-bar";
import { Tour } from "@/components/dashboard/tour";
import { CommandPalette } from "@/components/command-palette";

interface DashboardOverlaysProps {
  dialog: DashboardDialog | null;
  onDialogChange: (dialog: DashboardDialog | null) => void;
  isTouring: boolean;
  onStartTour: () => void;
  onEndTour: () => void;
}

/** Everything that opens on top of the dashboard. Loaded after the first paint. */
export function DashboardOverlays({
  dialog,
  onDialogChange,
  isTouring,
  onStartTour,
  onEndTour,
}: DashboardOverlaysProps) {
  const dialogProps = (name: DashboardDialog) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => onDialogChange(open ? name : null),
  });

  return (
    <>
      <CommandPalette onOpen={onDialogChange} onStartTour={onStartTour} />
      <AddDialog {...dialogProps("add")} />
      <ShareDialog {...dialogProps("share")} />
      <ImportDialog {...dialogProps("import")} />
      <PlansDialog {...dialogProps("plans")} />
      <TargetsDialog {...dialogProps("targets")} />
      <ShortcutsDialog {...dialogProps("shortcuts")} />
      {isTouring && <Tour onClose={onEndTour} />}
    </>
  );
}
