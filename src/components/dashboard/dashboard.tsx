"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { AnimatePresence, motion } from "framer-motion";
import { DetailDialogsProvider, type DetailDialogs } from "@/components/dashboard/detail-dialogs";
import { FutureView } from "@/components/dashboard/future-view";
import { LabView } from "@/components/dashboard/lab-view";
import { LunchMoneyNotice } from "@/components/dashboard/lunch-money-notice";
import { MobileNav } from "@/components/dashboard/mobile-nav";
import { PlayYear } from "@/components/dashboard/play-year";
import { PlanView } from "@/components/dashboard/plan-view";
import { Toaster } from "@/components/dashboard/toaster";
import { TransactionsView } from "@/components/dashboard/transactions-view";
import { TopBar, type DashboardDialog } from "@/components/dashboard/top-bar";
import { Reveal } from "@/components/dashboard/reveal";
import { Button } from "@/components/ui/button";
import { readStoredPlanHasData, useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { usePlanTitle } from "@/lib/plan-title";
import { isSamplePlan } from "@/lib/sample-plan";
import { useAgentAccess } from "@/lib/agent/access";
import { signOut, useOwner } from "@/lib/account";
import { readAccount } from "@/lib/account-read";
import { readOwner } from "@/lib/device";
import { finishSaving } from "@/lib/sync-status";
import { hasSeenTour, markTourSeen } from "@/lib/tour-storage";
import type { LogoPlace } from "@/components/dashboard/ring-menu";
import { useFlowSide } from "@/lib/flow-side";
import { loadLater } from "@/lib/load-later";
import { HAS_BACKEND } from "@/lib/has-backend";
import {
  DASHBOARD_VIEWS,
  setDashboardView,
  setPeriod,
  useDashboardView,
  usePeriod,
} from "@/lib/url-state";

const loadFlow = () => import("@/components/dashboard/flow-view").then((module) => module.FlowView);
const FlowView = loadLater(loadFlow);

const RingMenu = loadLater(() =>
  import("@/components/dashboard/ring-menu").then((module) => module.RingMenu),
);

const SettingsView = loadLater(() =>
  import("@/components/account/settings-view").then((module) => module.SettingsView),
);

const DashboardOverlays = loadLater(() =>
  import("@/components/dashboard/dashboard-overlays").then((module) => module.DashboardOverlays),
);

const AssistantGate = loadLater(() =>
  import("@/components/assistant/assistant-gate").then((module) => module.AssistantGate),
);

const AgentGate = loadLater(() =>
  import("@/components/agent/agent-gate").then((module) => module.AgentGate),
);

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

export function Dashboard() {
  const { state, undo, redo, createBackup, clearAllData } = useBudget();
  const { resolvedTheme, setTheme } = useTheme();
  const view = useDashboardView();
  const period = usePeriod();
  const flowSide = useFlowSide();
  const owner = useOwner();
  const agentAccess = useAgentAccess();
  const planTitle = usePlanTitle();
  const [dialog, setDialog] = useState<DashboardDialog | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [menuOrigin, setMenuOrigin] = useState<LogoPlace | null>(null);
  const [isHeroVisible, setIsHeroVisible] = useState(true);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const hasData = hasPlanData(state);
  // Shows by itself once, and only to someone who has nothing stored here yet.
  const [isTouring, setIsTouring] = useState(() => !hasSeenTour() && !readStoredPlanHasData());

  const startTour = useCallback(() => {
    setDashboardView("plan");
    setIsTouring(true);
  }, []);

  const endTour = useCallback(() => {
    markTourSeen();
    setIsTouring(false);
  }, []);

  // Each view mounts its own hero, so observe through a callback ref.
  const heroRef = useCallback((node: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    if (!node) return;
    observerRef.current = new IntersectionObserver(
      ([entry]) => setIsHeroVisible(entry.isIntersecting),
      { rootMargin: "-150px 0px 0px 0px" },
    );
    observerRef.current.observe(node);
  }, []);

  const detailDialogs = useMemo<DetailDialogs>(() => {
    const open = (name: DashboardDialog) => (id?: string) => {
      setDetailId(id ?? null);
      setDialog(name);
    };
    return {
      openPay: open("pay"),
      openDebt: open("debt"),
      openAsset: open("asset"),
      openBank: () => open("bank")(),
      openLunchMoney: () => open("lunch-money")(),
    };
  }, []);

  const closeMenu = useCallback(() => setMenuOrigin(null), []);

  const openPalette = useCallback(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }),
    );
  }, []);

  // Among transactions, adding means a purchase, not a plan item.
  const openAdd = useCallback(() => {
    const entry = document.querySelector<HTMLInputElement>("[name=purchase]");
    if (!entry) return setDialog("add");
    entry.focus({ preventScroll: true });
    entry.scrollIntoView({ block: "center" });
  }, []);

  const downloadBackup = useCallback(async () => {
    let backup = createBackup();
    if (HAS_BACKEND && readOwner()) {
      // Never export only the month that happens to be open.
      const full = await finishSaving() && await readAccount("all").catch(() => null);
      if (!full || full instanceof Response) {
        window.alert("Couldn’t download the full backup. Check your connection and try again.");
        return;
      }
      backup = JSON.stringify({ ...JSON.parse(createBackup()), spending: full.spending }, null, 2);
    }
    const url = URL.createObjectURL(new Blob([backup], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `oversight-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [createBackup]);

  /** Straight out, unless something would be lost. */
  const leave = useCallback(async () => {
    if ((await signOut()) !== "done") setDialog("sign-out");
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  // Not part of the first screen, but one tap away from it
  useEffect(() => {
    loadFlow().catch(() => undefined);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const key = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
        } else if (key === "y") {
          event.preventDefault();
          redo();
        }
        return;
      }
      if (event.altKey || event.repeat || document.querySelector("[role=dialog], [role=menu]")) return;

      const viewIndex = ["1", "2", "3", "4"].indexOf(key);
      if (viewIndex !== -1) setDashboardView(DASHBOARD_VIEWS[viewIndex]);
      else if (key === "o") document.querySelector<HTMLElement>("[data-logo]")?.click();
      else if (key === "n") openAdd();
      else if (key === "s" && hasData) setDialog("share");
      else if (key === "t") setDialog("targets");
      else if (key === "m") setPeriod(period === "year" ? "month" : "year");
      else if (key === "d") setTheme(resolvedTheme === "dark" ? "light" : "dark");
      else if (key === "a" && owner) window.dispatchEvent(new Event("oversight:assistant"));
      else if (key === "?") setDialog("shortcuts");
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo, hasData, period, resolvedTheme, setTheme, openAdd, owner]);

  return (
    <DetailDialogsProvider value={detailDialogs}>
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
      >
        Skip to content
      </a>
      <TopBar
        // Lab keeps its own result in view, and the plan’s figures don’t describe real purchases
        showSummary={!isHeroVisible && !["lab", "transactions", "settings"].includes(view) && !(view === "flow" && flowSide !== "planned")}
        onOpen={setDialog}
        onOpenPalette={openPalette}
        onOpenMenu={setMenuOrigin}
        onDownloadBackup={downloadBackup}
        onStartTour={startTour}
        onSignOut={leave}
      />
      <main id="main" className="mx-auto max-w-6xl px-4 pb-32 pt-6 sm:px-6 sm:pt-12 md:pb-16">
        <h1 className="sr-only">{planTitle}</h1>
        <AnimatePresence initial={false}>
          {/* Lab names the sample plan itself */}
          {isSamplePlan(state) && hasData && !["lab", "settings"].includes(view) && !(view === "flow" && flowSide !== "planned") && (
            <Reveal key="sample">
              <div className="mb-8 flex items-center gap-4 rounded-xl bg-muted py-2 pl-4 pr-2 text-sm">
                <p className="min-w-0 flex-1 text-muted-foreground">
                  <span className="font-medium text-foreground">Made-up numbers.</span> Change
                  anything you like.
                </p>
                <Button size="sm" className="shrink-0 pointer-coarse:h-11" onClick={clearAllData}>
                  Start my own
                </Button>
              </div>
            </Reveal>
          )}
        </AnimatePresence>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {view === "transactions" && <TransactionsView />}
            {view === "settings" && (
              <SettingsView onOpen={setDialog} onDownloadBackup={downloadBackup} onSignOut={leave} />
            )}
            {view === "plan" && (
              <PlanView
                heroRef={heroRef}
                onEditTargets={() => setDialog("targets")}
                onStartTour={isTouring ? undefined : startTour}
              />
            )}
            {view === "flow" && <FlowView heroRef={heroRef} />}
            {view === "future" && (
              <>
                <FutureView heroRef={heroRef} />
                <PlayYear />
              </>
            )}
            {view === "lab" && <LabView heroRef={heroRef} onShare={() => setDialog("share")} />}
          </motion.div>
        </AnimatePresence>
        <footer className="mt-12 flex flex-wrap justify-between gap-x-6 gap-y-1 text-xs text-muted-foreground">
          {!HAS_BACKEND && <p>Your plan stays in this browser. No account, nothing uploaded.</p>}
          <p>By Ali Shariatmadari</p>
        </footer>
      </main>
      <MobileNav onAdd={openAdd} />
      <RingMenu origin={menuOrigin} onClose={closeMenu} />
      <DashboardOverlays
        dialog={dialog}
        detailId={detailId}
        onDialogChange={setDialog}
        onDownloadBackup={downloadBackup}
        isTouring={isTouring}
        onStartTour={startTour}
        onEndTour={endTour}
      />
      {HAS_BACKEND && owner && <AssistantGate key={owner.id} />}
      {agentAccess !== "off" && <AgentGate access={agentAccess} />}
      {HAS_BACKEND && <LunchMoneyNotice onOpen={detailDialogs.openLunchMoney} />}
      <Toaster onDownloadBackup={downloadBackup} />
    </div>
    </DetailDialogsProvider>
  );
}
