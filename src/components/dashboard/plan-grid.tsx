"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Landmark, PiggyBank, Receipt, Shapes, type LucideIcon } from "lucide-react";
import { AssetSection } from "@/components/dashboard/asset-section";
import { CategorySection, InlineField } from "@/components/dashboard/category-section";
import { DebtSection } from "@/components/dashboard/debt-section";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import {
  EditingProvider,
  LedgerRow,
  Reveal,
  moveRowFocus,
} from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import { useBudget } from "@/lib/budget-context";
import {
  createCategory,
  getCategoryById,
  getSortedIncomeItems,
  getTopLevelCategories,
  getUnassignedItems,
  isBalanceOnly,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import {
  getIncomeColor,
  getUnassignedColor,
  resolveCategoryColor,
} from "@/lib/design-language";
import { usePeriod } from "@/lib/url-state";
import { cn, formatMoney } from "@/lib/utils";

/**
 * Resolve drops by what is actually under the pointer. Nested drop zones
 * (a subcategory card inside its parent's card) all contain the pointer at
 * once, so we pick the innermost — a drop lands on the subcategory only when
 * the pointer is over that card, and on the parent anywhere else in it.
 * closestCorners (the previous behavior) snapped to the nearest subcategory
 * even when the pointer was above it, in the parent's own area.
 */
const collideWithInnermostZone: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  // No pointer (keyboard drags) or pointer outside everything: old behavior.
  if (pointerCollisions.length === 0) return closestCorners(args);

  // A dragged category's original card still occupies space; never resolve
  // the drop to its own zone or the real target underneath would be masked.
  const activeId = String(args.active.id);
  const ownZoneId = activeId.startsWith("cat:")
    ? `zone:${activeId.slice("cat:".length)}`
    : null;
  const collisions = pointerCollisions.filter(
    (collision) => String(collision.id) !== ownZoneId,
  );

  // Item rows win over their enclosing zones (drops between items keep
  // their index-based positioning).
  const itemCollisions = collisions.filter(
    (collision) => !String(collision.id).startsWith("zone:"),
  );
  if (itemCollisions.length > 0) return itemCollisions;

  return [...collisions].sort((a, b) => {
    const rectA = args.droppableRects.get(a.id);
    const rectB = args.droppableRects.get(b.id);
    const areaA = rectA ? rectA.width * rectA.height : Number.POSITIVE_INFINITY;
    const areaB = rectB ? rectB.width * rectB.height : Number.POSITIVE_INFINITY;
    return areaA - areaB;
  });
};

/** The editable plan: income, then every category, on one ruled sheet. */
export function PlanGrid({ highlightedId }: { highlightedId: string | null }) {
  const { state, moveBudgetItem, moveCategory, getSubtreeTotalForCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = useMemo(() => ({ editingId, setEditingId }), [editingId]);
  const multiplier = period === "year" ? 12 : 1;

  const categories = useMemo(() => getTopLevelCategories(state), [state]);
  const unassigned = useMemo(
    () => getUnassignedItems(state).filter((item) => !isBalanceOnly(item)),
    [state],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const activeItem = activeDragId
    ? state.budgetItems.find((item) => item.id === activeDragId) ?? null
    : null;
  // Categories drag with a "cat:" prefix so they can't collide with item ids.
  const activeCategory = activeDragId?.startsWith("cat:")
    ? getCategoryById(state, activeDragId.slice("cat:".length))
    : null;

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null);
    const { active, over } = event;
    const activeId = String(active.id);

    if (!over) {
      // Dropped out in the wild: a nested subcategory becomes its own
      // top-level card.
      if (activeId.startsWith("cat:")) {
        moveCategory(activeId.slice("cat:".length), null);
      }
      return;
    }

    const overId = String(over.id);
    if (activeId === overId) return;

    // Dragging a category card: re-parent it (its whole subtree of items
    // and children moves along). moveCategory no-ops on cycles.
    if (activeId.startsWith("cat:")) {
      const categoryId = activeId.slice("cat:".length);
      let newParentId: string | null | undefined;
      if (overId.startsWith("zone:")) {
        const key = overId.slice("zone:".length);
        // The top-level zone and the Unassigned lane both promote it to a
        // top-level card.
        newParentId = key === "unassigned" || key === "top-level" ? null : key;
      } else {
        // Dropped onto an item row: join that item's category.
        const overItem = state.budgetItems.find((item) => item.id === overId);
        newParentId = overItem ? overItem.categoryId : undefined;
      }
      if (newParentId !== undefined) {
        moveCategory(categoryId, newParentId);
      }
      return;
    }

    // Dropping onto a zone (empty area of a category / unassigned).
    if (overId.startsWith("zone:")) {
      const key = overId.slice("zone:".length);
      const targetCategoryId = key === "unassigned" ? null : key;
      moveBudgetItem(activeId, targetCategoryId);
      return;
    }

    // Dropping onto another item: adopt that item's category and position.
    const overItem = state.budgetItems.find((item) => item.id === overId);
    if (!overItem) return;

    const siblings = state.budgetItems
      .filter((item) => item.categoryId === overItem.categoryId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const targetIndex = siblings.findIndex((item) => item.id === overId);

    moveBudgetItem(activeId, overItem.categoryId, targetIndex);
  };

  const showUnassigned = unassigned.length > 0 || activeItem !== null;
  const showPromoteZone = activeCategory?.parentCategoryId != null;
  const hasDebts = state.budgetItems.some((item) => item.debt);
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const cells =
    1 + categories.length + (hasAssets ? 1 : 0) + (hasDebts ? 1 : 0) + (showUnassigned ? 1 : 0) + (showPromoteZone ? 1 : 0);

  return (
    <EditingProvider value={editing}>
      <DndContext
        sensors={sensors}
        collisionDetection={collideWithInnermostZone}
        // Re-measure during the drag: autoscroll otherwise leaves every rect
        // stale, so drops resolve against positions from before the scroll.
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDragId(null)}
      >
        <div
          onKeyDown={(event) => {
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (step === 0 || !(event.target instanceof HTMLElement)) return;
            if (!event.target.matches("[data-row]")) return;
            if (moveRowFocus(event.target, step)) event.preventDefault();
          }}
          // One-pixel gaps over a border-coloured backing draw the rules.
          className="grid grid-cols-[minmax(0,1fr)] gap-px overflow-clip rounded-2xl border border-border bg-border lg:grid-cols-[repeat(2,minmax(0,1fr))]"
        >
          <IncomeSection />
          {categories.map((category) => (
            <motion.div
              key={category.id}
              layout="position"
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="min-w-0 bg-card"
            >
              <CategorySection category={category} isHighlighted={highlightedId === category.id} />
            </motion.div>
          ))}
          {showUnassigned && <UnassignedSection />}
          {hasAssets && <AssetSection />}
          {hasDebts && <DebtSection />}
          {showPromoteZone && <PromoteZone />}
          <AddCategory isWide={cells % 2 === 0} offersAsset={!hasAssets} offersDebt={!hasDebts} />
        </div>

        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
          {activeItem ? (
            <DragChip label={activeItem.label} amount={activeItem.amount * multiplier} />
          ) : activeCategory ? (
            <DragChip
              label={activeCategory.name}
              amount={getSubtreeTotalForCategory(activeCategory.id) * multiplier}
              color={resolveCategoryColor(
                activeCategory.colorToken,
                activeCategory.sortOrder,
                designLanguage,
              )}
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </EditingProvider>
  );
}

function DragChip({ label, amount, color }: { label: string; amount: number; color?: string }) {
  return (
    <motion.div
      initial={{ scale: 1 }}
      animate={{ scale: 1.03 }}
      transition={{ duration: 0.12 }}
      className="flex h-10 max-w-80 items-center justify-between gap-4 rounded-lg border border-border bg-popover px-3 text-sm shadow-xl"
    >
      <span className="flex min-w-0 items-center gap-2">
        {color && <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
        <span className="truncate font-medium">{label}</span>
      </span>
      <span className="tabular-nums text-muted-foreground">{formatMoney(amount)}</span>
    </motion.div>
  );
}

function SectionHeading({ name, color, total }: { name: string; color: string; total: number }) {
  return (
    <header className="flex min-h-8 items-center gap-2 pb-4">
      <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      <h2 className="flex-1 truncate text-base font-semibold">{name}</h2>
      <Money value={total} className="text-xl font-semibold tabular-nums tracking-tight" />
    </header>
  );
}

function IncomeSection() {
  const { state, getTotalIncome, addIncomeItem } = useBudget();
  const { openPay } = useDetailDialogs();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const items = getSortedIncomeItems(state);
  const color = getIncomeColor(designLanguage);
  const largest = Math.max(...items.map((item) => item.amount), 1);

  return (
    <section aria-label="Income" id="income" className="flex min-w-0 flex-col bg-card p-4 sm:p-6">
      <SectionHeading name="Income" color={color} total={getTotalIncome() * (period === "year" ? 12 : 1)} />
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <Reveal key={item.id}>
            <LedgerRow item={item} color={color} weight={item.amount / largest} />
          </Reveal>
        ))}
      </AnimatePresence>
      <QuickEntry
        isRow
        label="Add to Income"
        data-tour="income"
        placeholder={items.length === 0 ? "Try “Salary 5200” or “2400 biweekly”" : "Add…"}
        onAdd={addIncomeItem}
      />
      <button
        type="button"
        onClick={() => openPay()}
        className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
      >
        <Receipt className="size-4 shrink-0" aria-hidden="true" />
        Add a salary before tax
      </button>
      <p className="px-2.5 pt-2 text-xs text-muted-foreground">
        Anything you type here should be take-home pay, after tax. Amounts are monthly; add /yr, /wk
        or biweekly to convert.
      </p>
    </section>
  );
}

function UnassignedSection() {
  const { state, getTotalForCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const items = getUnassignedItems(state).filter((item) => !isBalanceOnly(item));
  const color = getUnassignedColor(designLanguage);
  const largest = Math.max(...items.map((item) => item.amount), 1);
  const { setNodeRef, isOver } = useDroppable({
    id: "zone:unassigned",
    data: { type: "zone", categoryId: null },
  });

  return (
    <motion.section
      ref={setNodeRef}
      aria-label="Unassigned"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      style={{ boxShadow: isOver ? `inset 0 0 0 2px ${color}` : undefined }}
      className="min-w-0 bg-card p-4 sm:p-6"
    >
      <SectionHeading
        name="Unassigned"
        color={color}
        total={getTotalForCategory(null) * (period === "year" ? 12 : 1)}
      />
      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <AnimatePresence initial={false}>
          {items.map((item) => (
            <Reveal key={item.id}>
              <LedgerRow item={item} color={color} weight={item.amount / largest} />
            </Reveal>
          ))}
        </AnimatePresence>
      </SortableContext>
      {items.length === 0 && (
        <p className="px-2.5 py-2 text-sm text-muted-foreground">Drop here to take it out of a category</p>
      )}
    </motion.section>
  );
}

function PromoteZone() {
  const { setNodeRef, isOver } = useDroppable({
    id: "zone:top-level",
    data: { type: "zone", categoryId: null },
  });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex min-h-32 items-center justify-center bg-card p-6 text-center text-sm text-muted-foreground transition-colors",
        isOver && "bg-muted text-foreground",
      )}
    >
      Drop here to make it a top-level category
    </div>
  );
}

function AddCategory({
  isWide,
  offersAsset,
  offersDebt,
}: {
  isWide: boolean;
  offersAsset: boolean;
  offersDebt: boolean;
}) {
  const { openAsset, openDebt } = useDetailDialogs();
  const { state, addCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [isAdding, setIsAdding] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(null);

  // Go straight on to filling in the category that was just made.
  useEffect(() => {
    if (!addedId) return;
    document
      .querySelector<HTMLInputElement>(`#category-${CSS.escape(addedId)} input[data-row]`)
      ?.focus();
  }, [addedId]);

  if (isAdding) {
    return (
      <div className={cn("flex min-h-16 items-center bg-card px-4 sm:px-6", isWide && "lg:col-span-2")}>
        <InlineField
          label="New category name"
          initialValue=""
          placeholder="Category name…"
          className="w-full max-w-64"
          onCommit={(name) => setAddedId(addCategory(name).id)}
          onClose={() => setIsAdding(false)}
        />
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-16 items-center bg-card px-1.5 py-2 sm:gap-2 sm:px-6", isWide && "lg:col-span-2")}>
      <AddButton
        Icon={Shapes}
        // The colour it's about to get
        color={resolveCategoryColor(createCategory(state, "").colorToken, 0, designLanguage)}
        isStacked={offersAsset || offersDebt}
        onClick={() => setIsAdding(true)}
      >
        Add category
      </AddButton>
      {offersAsset && (
        <AddButton Icon={PiggyBank} color="var(--positive)" isStacked onClick={() => openAsset()}>
          Add asset
        </AddButton>
      )}
      {offersDebt && (
        <AddButton Icon={Landmark} color="var(--negative)" isStacked onClick={() => openDebt()}>
          Add debt
        </AddButton>
      )}
    </div>
  );
}

function AddButton({
  Icon,
  color,
  isStacked,
  onClick,
  children,
}: {
  Icon: LucideIcon;
  color: string;
  /** On a phone, puts the label under the icon so a few fit side by side. */
  isStacked: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group/add flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        isStacked && "max-sm:flex-1 max-sm:flex-col max-sm:gap-1.5 max-sm:px-1 max-sm:py-2 max-sm:text-xs",
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-lg transition-transform duration-150 group-hover/add:scale-110 group-active/add:scale-95 motion-reduce:transform-none"
        style={{ color, background: `color-mix(in oklab, ${color} 14%, transparent)` }}
      >
        <Icon className="size-4" />
      </span>
      {children}
    </button>
  );
}
