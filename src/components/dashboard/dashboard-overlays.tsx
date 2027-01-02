"use client";

import { SignOutDialog } from "@/components/account/sign-out-dialog";
import { StartOverDialog } from "@/components/account/start-over-dialog";
import { AddDialog } from "@/components/dashboard/add-dialog";
import { AssetDialog } from "@/components/dashboard/asset-dialog";
import { BankConnectDialog } from "@/components/dashboard/bank-connect-dialog";
import { BankDialog } from "@/components/dashboard/bank-dialog";
import { DebtDialog } from "@/components/dashboard/debt-dialog";
import { ImportDialog } from "@/components/dashboard/import-dialog";
import { LunchMoneyDialog } from "@/components/dashboard/lunch-money-dialog";
import { OldTaggedFile } from "@/components/dashboard/old-tagged-file";
import { PayDialog } from "@/components/dashboard/pay-dialog";
import { PlansDialog } from "@/components/dashboard/plans-dialog";
import { ShareDialog } from "@/components/dashboard/share-dialog";
import { ShortcutsDialog } from "@/components/dashboard/shortcuts-dialog";
import { TargetsDialog } from "@/components/dashboard/targets-dialog";
import type { DashboardDialog } from "@/components/dashboard/top-bar";
import { Tour } from "@/components/dashboard/tour";
import { CommandPalette } from "@/components/command-palette";

interface DashboardOverlaysProps {
  dialog: DashboardDialog | null;
  /** What the pay, debt or asset dialog is about; null adds something new. */
  detailId: string | null;
  onDialogChange: (dialog: DashboardDialog | null) => void;
  onDownloadBackup: () => void;
  isTouring: boolean;
  onStartTour: () => void;
  onEndTour: () => void;
}

/** Everything that opens on top of the dashboard. Loaded after the first paint. */
export function DashboardOverlays({
  dialog,
  detailId,
  onDialogChange,
  onDownloadBackup,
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
      <OldTaggedFile />
      <CommandPalette onOpen={onDialogChange} onStartTour={onStartTour} />
      <AddDialog {...dialogProps("add")} />
      <PayDialog {...dialogProps("pay")} incomeId={detailId} />
      <DebtDialog {...dialogProps("debt")} itemId={detailId} />
      <BankDialog {...dialogProps("bank")} />
      <BankConnectDialog {...dialogProps("banks")} bankId={detailId} />
      <LunchMoneyDialog {...dialogProps("lunch-money")} />
      <AssetDialog {...dialogProps("asset")} assetId={detailId} />
      <ShareDialog {...dialogProps("share")} />
      <ImportDialog {...dialogProps("import")} />
      <PlansDialog {...dialogProps("plans")} />
      <TargetsDialog {...dialogProps("targets")} />
      <ShortcutsDialog {...dialogProps("shortcuts")} />
      <SignOutDialog {...dialogProps("sign-out")} />
      <StartOverDialog {...dialogProps("start-over")} onDownloadBackup={onDownloadBackup} />
      {isTouring && <Tour onClose={onEndTour} />}
    </>
  );
}
