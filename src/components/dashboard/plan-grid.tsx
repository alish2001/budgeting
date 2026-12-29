"use client";

import { useEffect, useState } from "react";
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
import { ArrowUpDown, CircleDashed, Gem, Landmark, Shapes, type LucideIcon } from "lucide-react";
import { AssetSection } from "@/components/dashboard/asset-section";
import { CategoryGlyph, IconTile } from "@/components/dashboard/category-icon";
import { CategorySection, InlineField } from "@/components/dashboard/category-section";
import { DebtSection } from "@/components/dashboard/debt-section";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { IncomeSection } from "@/components/dashboard/income-section";
import { LedgerRow, moveRowFocus } from "@/components/dashboard/ledger-row";
import { Reveal } from "@/components/dashboard/reveal";
import { usePlanOrder } from "@/components/dashboard/plan-order";
import { PlanSection, CARD_CLASS } from "@/components/dashboard/plan-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBudget } from "@/lib/budget-context";
import { createCategory, getCategoryById } from "@/lib/budget-plan";
import { getCategoryIcon, guessCategoryIcon, type CategoryIconId } from "@/lib/category-icons";
import { setCollapsed, useCollapsedSections } from "@/lib/collapsed-sections";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { setPlanSort } from "@/lib/plan-sort";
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
  const ownZoneId = activeId.startsWith("cat:") ? `zone:${activeId.slice("cat:".length)}` : null;
  const collisions = pointerCollisions.filter((collision) => String(collision.id) !== ownZoneId);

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

/** The editable plan: income on one line, then a card for each top-level category. */
export function PlanGrid({ highlightedId }: { highlightedId: string | null }) {
  const { state, moveBudgetItem, moveCategory, getSubtreeTotalForCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const multiplier = period === "year" ? 12 : 1;

  const { isRanked, topLevel: categories, unassigned } = usePlanOrder();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const activeItem = activeDragId
    ? (state.budgetItems.find((item) => item.id === activeDragId) ?? null)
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

    // Ranked rows have a set place, so a drop only ever changes the category.
    if (isRanked) {
      const item = state.budgetItems.find((candidate) => candidate.id === activeId);
      if (item?.categoryId !== overItem.categoryId) moveBudgetItem(activeId, overItem.categoryId);
      return;
    }
    moveBudgetItem(activeId, overItem.categoryId, targetIndex);
  };

  const showUnassigned = unassigned.length > 0 || activeItem !== null;
  const showPromoteZone = activeCategory?.parentCategoryId != null;
  const hasDebts = state.budgetItems.some((item) => item.debt);
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const collapsed = useCollapsedSections();
  const isAllCollapsed = categories.every((category) => collapsed.includes(category.id));

  return (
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
      >
        <IncomeSection />
        <div className="mt-8 space-y-4">
          <div className="mb-2 flex flex-wrap items-center gap-x-1">
            <p className="mr-auto text-sm text-muted-foreground">
              Where it goes<span className="max-sm:hidden">, as a share of income</span>
            </p>
            <SortMenu />
            {categories.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2.5 px-2.5 font-normal text-muted-foreground pointer-coarse:h-11"
                onClick={() =>
                  setCollapsed(
                    categories.map((category) => category.id),
                    !isAllCollapsed,
                  )
                }
              >
                {isAllCollapsed ? "Expand all" : "Collapse all"}
              </Button>
            )}
          </div>
          {categories.map((category) => (
            <motion.div
              key={category.id}
              layout="position"
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className={CARD_CLASS}
            >
              <CategorySection category={category} isHighlighted={highlightedId === category.id} />
            </motion.div>
          ))}
          {showUnassigned && <UnassignedSection />}
          {showPromoteZone && <PromoteZone />}
          {hasAssets && (
            <div className={CARD_CLASS}>
              <AssetSection />
            </div>
          )}
          {hasDebts && (
            <div className={CARD_CLASS}>
              <DebtSection />
            </div>
          )}
          <AddCategory offersAsset={!hasAssets} offersDebt={!hasDebts} />
        </div>
      </div>

      <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
        {activeItem ? (
          <DragChip label={activeItem.label} amount={activeItem.amount * multiplier} />
        ) : activeCategory ? (
          <DragChip
            label={activeCategory.name}
            amount={getSubtreeTotalForCategory(activeCategory.id) * multiplier}
            icon={getCategoryIcon(activeCategory)}
            color={resolveCategoryColor(
              activeCategory.colorToken,
              activeCategory.sortOrder,
              designLanguage,
            )}
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function DragChip({
  label,
  amount,
  color,
  icon,
}: {
  label: string;
  amount: number;
  color?: string;
  icon?: CategoryIconId;
}) {
  return (
    <motion.div
      initial={{ scale: 1 }}
      animate={{ scale: 1.03 }}
      transition={{ duration: 0.12 }}
      className="flex h-10 max-w-80 items-center justify-between gap-4 rounded-lg border border-border bg-popover px-3 text-sm shadow-xl"
    >
      <span className="flex min-w-0 items-center gap-2">
        {color && icon && (
          <IconTile color={color}>
            <CategoryGlyph id={icon} />
          </IconTile>
        )}
        <span className="truncate font-medium">{label}</span>
      </span>
      <span className="tabular-nums text-muted-foreground">{formatMoney(amount)}</span>
    </motion.div>
  );
}

function SortMenu() {
  const { isRanked } = usePlanOrder();
  const label = isRanked ? "Largest first" : "My order";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Sort: ${label}`}
          className="px-2.5 font-normal text-muted-foreground pointer-coarse:h-11"
        >
          <ArrowUpDown /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={isRanked ? "largest" : "manual"}
          onValueChange={(value) => setPlanSort(value === "manual" ? "manual" : "largest")}
        >
          <DropdownMenuRadioItem value="largest">Largest first</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="manual">My order</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UnassignedSection() {
  const { getTotalForCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const { isRanked, unassigned: items } = usePlanOrder();
  const color = getUnassignedColor(designLanguage);
  const total = getTotalForCategory(null);
  const { setNodeRef, isOver } = useDroppable({
    id: "zone:unassigned",
    data: { type: "zone", categoryId: null },
  });

  return (
    <motion.div
      ref={setNodeRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className={CARD_CLASS}
      style={{ boxShadow: isOver ? `inset 0 0 0 2px ${color}` : undefined }}
    >
      <PlanSection
        id="unassigned"
        name="Unassigned"
        Icon={CircleDashed}
        color={color}
        total={total * (period === "year" ? 12 : 1)}
      >
        <SortableContext
          items={items.map((item) => item.id)}
          strategy={isRanked ? () => null : verticalListSortingStrategy}
        >
          <div className="divide-y divide-border/60">
            <AnimatePresence initial={false}>
              {items.map((item) => (
                <Reveal key={item.id}>
                  <LedgerRow item={item} color={color} />
                </Reveal>
              ))}
            </AnimatePresence>
          </div>
        </SortableContext>
        {items.length === 0 && (
          <p className="px-(--gutter) py-3 text-sm text-muted-foreground">
            Drop here to take it out of a category
          </p>
        )}
      </PlanSection>
    </motion.div>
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
        "flex min-h-24 items-center justify-center rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground transition-colors",
        isOver && "bg-muted text-foreground",
      )}
    >
      Drop here to make it a top-level category
    </div>
  );
}

function AddCategory({ offersAsset, offersDebt }: { offersAsset: boolean; offersDebt: boolean }) {
  const { openAsset, openDebt } = useDetailDialogs();
  const { state, addCategory } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [isAdding, setIsAdding] = useState(false);
  const [typedName, setTypedName] = useState("");
  // The colour it's about to get
  const color = resolveCategoryColor(createCategory(state, "").colorToken, 0, designLanguage);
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
      <div className="flex min-h-16 items-center gap-2.5">
        {/* Changes to suit the name while it's typed. */}
        <IconTile color={color} className="size-8 rounded-lg [&_svg]:size-4">
          <CategoryGlyph id={guessCategoryIcon(typedName)} />
        </IconTile>
        <InlineField
          label="New category name"
          initialValue=""
          placeholder="Category name…"
          className="w-full max-w-64"
          onCommit={(name) => setAddedId(addCategory(name).id)}
          onType={setTypedName}
          onClose={() => {
            setIsAdding(false);
            setTypedName("");
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-16 items-center sm:-ml-2.5 sm:gap-2">
      <AddButton
        Icon={Shapes}
        color={color}
        isStacked={offersAsset || offersDebt}
        onClick={() => setIsAdding(true)}
      >
        Add category
      </AddButton>
      {offersAsset && (
        <AddButton Icon={Gem} color="var(--positive)" isStacked onClick={() => openAsset()}>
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
        isStacked &&
          "max-sm:flex-1 max-sm:flex-col max-sm:gap-1.5 max-sm:px-1 max-sm:py-2 max-sm:text-xs",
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
