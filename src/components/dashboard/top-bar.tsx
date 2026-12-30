"use client";

import { useMemo } from "react";
import { useTheme } from "next-themes";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Command,
  Download,
  Eraser,
  FileDown,
  FolderOpen,
  Keyboard,
  MoreHorizontal,
  Moon,
  Pencil,
  Receipt,
  Redo2,
  Save,
  Share2,
  Signpost,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Undo2,
} from "lucide-react";
import { AccountMenu } from "@/components/account/account-menu";
import { InlineField } from "@/components/dashboard/category-section";
import { LogoMark } from "@/components/dashboard/logo-mark";
import type { LogoPlace } from "@/components/dashboard/ring-menu";
import { Money } from "@/components/dashboard/money";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBudget } from "@/lib/budget-context";
import { HAS_BACKEND } from "@/lib/has-backend";
import { hasPlanData } from "@/lib/budget-plan";
import { getLogoState } from "@/lib/ring-shapes";
import { summarizePlan } from "@/lib/plan-summary";
import {
  openTransactions,
  setDashboardView,
  useDashboardView,
  usePeriod,
  type DashboardView,
} from "@/lib/url-state";
import { cn } from "@/lib/utils";

export const VIEW_OPTIONS: { value: DashboardView; label: string; hint: string }[] = [
  { value: "plan", label: "Plan", hint: "1" },
  { value: "flow", label: "Flow", hint: "2" },
  { value: "future", label: "Future", hint: "3" },
  { value: "lab", label: "Lab", hint: "4" },
];

export type DashboardDialog =
  | "share"
  | "import"
  | "plans"
  | "targets"
  | "shortcuts"
  | "add"
  | "pay"
  | "debt"
  | "asset"
  | "bank"
  | "lunch-money"
  | "sign-out"
  | "start-over";

interface TopBarProps {
  /** The hero has scrolled away, so keep its figures in reach here. */
  showSummary: boolean;
  isRenaming: boolean;
  onRenamingChange: (isRenaming: boolean) => void;
  onOpen: (dialog: DashboardDialog) => void;
  onOpenPalette: () => void;
  /** Grows out of the logo, so it needs to know where that is. */
  onOpenMenu: (origin: LogoPlace) => void;
  onDownloadBackup: () => void;
  onStartTour: () => void;
  onSignOut: () => void;
}

function getLogoPlace(button: HTMLElement): LogoPlace {
  const turnOf = (ring: string) => {
    const element = button.querySelector(ring);
    return element ? (parseFloat(getComputedStyle(element).rotate) || 0) / 360 : 0;
  };
  return {
    rect: button.querySelector("svg")!.getBoundingClientRect(),
    turns: [turnOf(".logo-mark-outer"), turnOf(".logo-mark-inner")],
  };
}

export function TopBar({
  showSummary,
  isRenaming,
  onRenamingChange,
  onOpen,
  onOpenPalette,
  onOpenMenu,
  onDownloadBackup,
  onStartTour,
  onSignOut,
}: TopBarProps) {
  const {
    state,
    spending,
    undo,
    redo,
    canUndo,
    canRedo,
    clearAllData,
    openSamplePlan,
    setCurrentBudgetName,
    saveCurrentBudget,
  } = useBudget();
  const { resolvedTheme, setTheme } = useTheme();
  const view = useDashboardView();
  const period = usePeriod();
  const { spending: planned, leftover } = summarizePlan(state, period);
  const hasData = hasPlanData(state);
  const logo = useMemo(() => getLogoState(state), [state]);
  // With an account button beside them, Redo and Share give way on medium screens
  const isDark = resolvedTheme === "dark";

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-colors duration-200",
        showSummary ? "border-border" : "border-transparent",
      )}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:px-6 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="@container relative flex h-full min-w-0 flex-1 items-center">
          <button
            type="button"
            aria-label="Oversight menu"
            aria-haspopup="dialog"
            title="Menu (O)"
            data-logo=""
            onClick={(event) => onOpenMenu(getLogoPlace(event.currentTarget))}
            className="-ml-2.5 mr-0.5 flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <LogoMark logo={logo} className="size-6" />
          </button>
          <AnimatePresence mode="popLayout" initial={false}>
            {showSummary && hasData && !isRenaming ? (
              <motion.div
                key="summary"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 14 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                // What doesn't fit wraps out of sight, so it never runs into the buttons
                className="flex h-7 min-w-0 flex-wrap items-baseline gap-x-4 overflow-hidden whitespace-nowrap"
              >
                <span className="flex items-baseline gap-1.5">
                  <Money whole value={planned} className="text-lg font-semibold tracking-tight tabular-nums" />
                  <span className="text-xs text-muted-foreground @max-[16rem]:sr-only">spent</span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <Money
                    whole
                    value={Math.abs(leftover)}
                    className={cn(
                      "text-lg font-semibold tracking-tight tabular-nums",
                      leftover < 0 ? "text-negative" : "text-positive",
                    )}
                  />
                  <span className="text-xs text-muted-foreground @max-[16rem]:sr-only">{leftover < 0 ? "over" : "left"}</span>
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="name"
                initial={{ opacity: 0, y: -14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -14 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-w-0 items-center gap-2"
              >
                <span data-wordmark="" className={cn("delight-serif-display text-lg font-semibold tracking-tight", hasData && "max-sm:sr-only")}>
                  Oversight
                </span>
                {hasData && (
                  <>
                    <span className="text-border max-sm:hidden" aria-hidden="true">/</span>
                    {isRenaming ? (
                      <InlineField
                        label="Budget name"
                        initialValue={state.name ?? ""}
                        placeholder="Plan name…"
                        className="w-44"
                        onCommit={setCurrentBudgetName}
                        onClose={() => onRenamingChange(false)}
                      />
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`${state.name ?? "Plan"}, plan menu`}
                            className="flex h-10 min-w-0 items-center gap-1 rounded-md text-sm font-medium outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring sm:px-1.5"
                          >
                            <span className="truncate">{state.name ?? "Plan"}</span>
                            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="start"
                          onCloseAutoFocus={(event) => event.preventDefault()}
                        >
                          <DropdownMenuItem onSelect={() => onRenamingChange(true)}>
                            <Pencil className="size-4" /> Rename…
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              saveCurrentBudget(state.name);
                              onOpen("plans");
                            }}
                          >
                            <Save className="size-4" /> Save a copy
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onOpen("plans")}>
                            <FolderOpen className="size-4" /> Saved plans…
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <Segmented
          label="View"
          value={view}
          options={VIEW_OPTIONS}
          onChange={setDashboardView}
          data-tour="views"
          className="max-md:hidden"
        />

        <div className="flex shrink-0 items-center justify-end gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11"
            onClick={undo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (⌘Z)"
          >
            <Undo2 />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={HAS_BACKEND ? "max-lg:hidden" : "max-sm:hidden"}
            onClick={redo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (⇧⌘Z)"
          >
            <Redo2 />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={cn("pointer-coarse:size-11", view === "transactions" && "bg-muted")}
            onClick={() => openTransactions()}
            aria-label="Transactions"
            aria-current={view === "transactions" ? "page" : undefined}
            title="Transactions"
          >
            <Receipt />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={cn("max-lg:hidden", HAS_BACKEND && "max-xl:pointer-coarse:hidden")}
            onClick={onOpenPalette}
            aria-label="Open command menu"
            data-tour="commands"
            title="Commands (⌘K)"
          >
            <Command />
          </Button>
          <Button
            size="sm"
            className={cn("mx-1 rounded-full px-4", HAS_BACKEND ? "max-lg:hidden" : "max-sm:hidden")}
            onClick={() => onOpen("share")}
            disabled={!hasData}
            title="Share (S)"
          >
            Share
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={cn("pointer-coarse:size-11", !HAS_BACKEND && "-mr-2")} aria-label="More">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem className={HAS_BACKEND ? "lg:hidden" : "sm:hidden"} disabled={!hasData} onSelect={() => onOpen("share")}>
                <Share2 className="size-4" /> Share…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenPalette}>
                <Command className="size-4" /> Commands
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOpen("targets")}>
                <SlidersHorizontal className="size-4" /> Targets…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTheme(isDark ? "light" : "dark")}>
                {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                {isDark ? "Light mode" : "Dark mode"}
              </DropdownMenuItem>
              <DropdownMenuItem className="max-md:hidden" onSelect={() => onOpen("shortcuts")}>
                <Keyboard className="size-4" /> Keyboard shortcuts
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onOpen("import")}>
                <Download className="size-4" /> Import or restore…
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!hasData && spending.transactions.length === 0}
                onSelect={onDownloadBackup}
              >
                <FileDown className="size-4" /> Download backup
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onStartTour}>
                <Signpost className="size-4" /> Take the tour
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={openSamplePlan}>
                <Sparkles className="size-4" /> Open a sample plan
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!hasData} onSelect={clearAllData}>
                <Eraser className="size-4" /> Clear plan
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {HAS_BACKEND && <AccountMenu onSignOut={onSignOut} />}
        </div>
      </div>
    </header>
  );
}
