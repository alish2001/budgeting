"use client";

import { useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CornerDownRight,
  GripVertical,
  MoreHorizontal,
  Palette,
  Pencil,
  PiggyBank,
  Target,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CategoryGlyph, IconTile } from "@/components/dashboard/category-icon";
import { LedgerRow } from "@/components/dashboard/ledger-row";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import {
  COLUMNS_CLASS,
  Figures,
  GUTTER_CLASS,
  HANDLE_CLASS,
  ICON_CLASS,
  SectionToggle,
  toggleFromHeader,
} from "@/components/dashboard/plan-section";
import { usePlanOrder } from "@/components/dashboard/plan-order";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import type { BudgetCategory } from "@/types/budget";
import { useBudget } from "@/lib/budget-context";
import {
  getChildCategories,
  getDescendantCategoryIds,
  areTargetsShown,
  hasChildTargetOverflow,
  isSavingsCategory,
  isTransferCategory,
} from "@/lib/budget-plan";
import { getCategoryIcon } from "@/lib/category-icons";
import { setCollapsed, useCollapsedSections } from "@/lib/collapsed-sections";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getGradientEnd, resolveCategoryColor } from "@/lib/design-language";
import { loadLater } from "@/lib/load-later";
import { usePeriod } from "@/lib/url-state";
import { cn, formatMoney, formatPercent } from "@/lib/utils";

const DeleteCategoryDialog = loadLater(() =>
  import("@/components/dashboard/delete-category-dialog").then(
    (module) => module.DeleteCategoryDialog,
  ),
);

const CategoryLookDialog = loadLater(() =>
  import("@/components/dashboard/category-look-dialog").then((module) => module.CategoryLookDialog),
);

const EXAMPLES: [RegExp, string][] = [
  [/need|essential|bill|fixed/i, "Groceries 550"],
  [/want|fun|lifestyle/i, "Dining out 200"],
  [/sav|invest|retire/i, "Emergency fund 300"],
  [/hous|home/i, "Rent 1800"],
  [/car|transport/i, "Insurance 1200/yr"],
];

function exampleFor(name: string): string {
  const example = EXAMPLES.find(([pattern]) => pattern.test(name))?.[1];
  return example ? `Try “${example}”` : "Add a name and amount";
}

/** A one-line text field that commits on Enter or blur. */
export function InlineField({
  label,
  initialValue,
  placeholder,
  inputMode,
  onType,
  onCommit,
  onClose,
  className,
}: {
  label: string;
  initialValue: string;
  placeholder?: string;
  inputMode?: "decimal";
  onType?: (value: string) => void;
  onCommit: (value: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <input
      autoFocus
      name="inline-field"
      autoComplete="off"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      inputMode={inputMode}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setValue(event.target.value);
        onType?.(event.target.value);
      }}
      onBlur={() => {
        if (value.trim()) onCommit(value.trim());
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm",
        className,
      )}
    />
  );
}

/** Padding that keeps a nested box’s figures in line with those outside it. */
const NESTED_END = [13, 7];

/** Ranked rows have a set place, so nothing makes room while one is dragged. */
const stayPut = () => null;

interface CategorySectionProps {
  category: BudgetCategory;
  depth?: number;
  isHighlighted?: boolean;
}

export function CategorySection({ category, depth = 0, isHighlighted }: CategorySectionProps) {
  const {
    state,
    getSubtreeTotalForCategory,
    getEffectiveTargetForCategory,
    getTotalIncome,
    addBudgetItem,
    addCategory,
    renameCategory,
    deleteCategory,
    updateCategoryTarget,
    setCategoryKind,
    reorderCategories,
  } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const [mode, setMode] = useState<"idle" | "rename" | "target" | "subcategory">("idle");
  const openedFieldRef = useRef(false);
  const isExpanded = !useCollapsedSections().includes(category.id);
  const toggle = () => setCollapsed([category.id], isExpanded);
  const [isChoosingLook, setIsChoosingLook] = useState(false);
  // While it's being renamed, the icon keeps up with what's typed.
  const [typedName, setTypedName] = useState<string | null>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  const isNested = depth > 0;
  const kindLabel = isNested ? "subcategory" : "category";
  const multiplier = period === "year" ? 12 : 1;
  const color = resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage);
  const { isRanked, entriesOf, percentOf, barFor } = usePlanOrder();
  const entries = entriesOf(category.id);
  const itemIds = entries.filter((entry) => entry.kind === "item").map((entry) => entry.id);
  const total = getSubtreeTotalForCategory(category.id);
  // Folded, a section still says what's in it.
  const contents = entries
    .map((entry) => (entry.kind === "item" ? entry.item.label : entry.category.name))
    .join(", ");
  const income = getTotalIncome();
  const showsTargets = areTargetsShown(state);
  const target = showsTargets ? getEffectiveTargetForCategory(category.id) : 0;
  const isSavings = isSavingsCategory(state, category.id);
  const isTransfer = isTransferCategory(state, category.id);
  const gap = (target / 100) * income - total;
  const isOnTarget = Math.abs(gap) < income * 0.01;
  // Only overspending is a problem; savings still to go is just progress.
  const isOverspent = !isOnTarget && !isSavings && gap < 0;

  const parentId = category.parentCategoryId ?? null;
  const siblings = getChildCategories(state, parentId);
  const siblingIndex = siblings.findIndex((sibling) => sibling.id === category.id);

  const moveBy = (step: -1 | 1) => {
    const ids = siblings.map((sibling) => sibling.id);
    [ids[siblingIndex], ids[siblingIndex + step]] = [ids[siblingIndex + step], ids[siblingIndex]];
    reorderCategories(parentId, ids);
  };

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `zone:${category.id}`,
    data: { type: "zone", categoryId: category.id },
  });
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({
    id: `cat:${category.id}`,
    data: { type: "category", categoryId: category.id },
  });

  const statusText =
    isTransfer ||
    target <= 0 || income <= 0
      ? null
      : isOnTarget
        ? "On target"
        : `${formatMoney(Math.round(Math.abs(gap) * multiplier))} ${
            gap > 0 ? (isSavings ? "to go" : "to spare") : isSavings ? "ahead" : "over"
          }`;

  const body = (
    <div className="divide-y divide-border/60">
      <SortableContext items={itemIds} strategy={isRanked ? stayPut : verticalListSortingStrategy}>
        <AnimatePresence initial={false}>
          {entries.map((entry) => (
            // Slides to its new place when the ranking changes.
            <Reveal key={entry.id} slides={isRanked}>
              {entry.kind === "item" ? (
                <LedgerRow item={entry.item} color={color} />
              ) : (
                <CategorySection category={entry.category} depth={depth + 1} />
              )}
            </Reveal>
          ))}
        </AnimatePresence>
      </SortableContext>

      {mode === "subcategory" && (
        <div className="flex items-center py-1.5 pl-(--gutter) pr-4">
          <InlineField
            label="New subcategory name"
            initialValue=""
            placeholder="Subcategory name…"
            className="w-full max-w-64"
            onCommit={(name) => addCategory(name, { parentCategoryId: category.id })}
            onClose={() => setMode("idle")}
          />
        </div>
      )}

      <QuickEntry
        isRow
        isInColumns
        label={`Add to ${category.name}`}
        data-tour="expense"
        placeholder={entries.length === 0 ? exampleFor(category.name) : "Add…"}
        onAdd={(label, amount) => addBudgetItem(category.id, label, amount)}
      />
    </div>
  );

  const openField = (field: typeof mode) => {
    openedFieldRef.current = true;
    setMode(field);
  };

  return (
    <section
      ref={(node) => {
        setDropRef(node);
        setDragRef(node);
      }}
      id={`category-${category.id}`}
      aria-label={category.name}
      style={
        {
          opacity: isDragging ? 0.35 : 1,
          // An outline paints over the heading’s tint; a shadow would hide behind it.
          outline: `2px solid ${isOver ? color : "transparent"}`,
          outlineOffset: -2,
          ...(isNested && { "--end": `${NESTED_END[Math.min(depth, NESTED_END.length) - 1]}px` }),
        } as React.CSSProperties
      }
      className={cn(
        "relative min-w-0 scroll-mt-20 transition-opacity duration-150",
        // Set in under its parent’s name, in a box of its own.
        isNested &&
          "my-2 ml-3 overflow-clip rounded-xl border border-border bg-card sm:ml-(--gutter)",
        depth === 1 && "mr-1.5",
        depth === 2 && "mr-[5px]",
      )}
    >
      <header
        className="group/head cursor-pointer transition-[background-color] duration-150"
        style={{
          backgroundColor: `color-mix(in oklab, ${color} ${isHighlighted ? 22 : isNested ? 7 : 10}%, transparent)`,
        }}
        onClick={(event) => toggleFromHeader(event, toggle)}
      >
        <div
          className={cn(
            "relative",
            isNested ? "min-h-11" : "min-h-13",
            GUTTER_CLASS,
            COLUMNS_CLASS,
          )}
        >
          <button
            type="button"
            aria-label={`Icon and color of ${category.name}`}
            title="Icon and color"
            onClick={() => setIsChoosingLook(true)}
            className={cn(
              ICON_CLASS,
              // A fingertip needs more room than the icon takes.
              "z-10 rounded-md outline-none transition-[filter] after:absolute after:-inset-1 after:content-[''] hover:brightness-125 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-2.5",
            )}
          >
            <IconTile color={color}>
              <CategoryGlyph
                id={getCategoryIcon({ ...category, name: typedName ?? category.name })}
              />
            </IconTile>
          </button>
          <button
            type="button"
            data-handle=""
            aria-label={`Drag ${category.name} ${kindLabel}`}
            className={cn(HANDLE_CLASS, "group-hover/head:opacity-100")}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" />
          </button>

          <div className="flex min-w-0 items-center gap-1">
            {mode === "rename" ? (
              <InlineField
                label="Category name"
                initialValue={category.name}
                className="w-full max-w-56"
                onType={setTypedName}
                onCommit={(name) => renameCategory(category.id, name)}
                onClose={() => {
                  setMode("idle");
                  setTypedName(null);
                }}
              />
            ) : (
              <h2
                className={cn(
                  "min-w-0 font-semibold",
                  isNested ? "text-sm" : "text-base tracking-tight",
                )}
              >
                <SectionToggle name={category.name} isExpanded={isExpanded} onToggle={toggle} />
              </h2>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`${category.name} options`}
                  className="text-muted-foreground pointer-coarse:size-11"
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                // Let the field that a menu item opened keep the focus, even when
                // it was filled in before the menu finished closing.
                onCloseAutoFocus={(event) => {
                  if (openedFieldRef.current) event.preventDefault();
                  openedFieldRef.current = false;
                }}
              >
                <DropdownMenuItem onSelect={() => openField("rename")}>
                  <Pencil className="size-4" /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setIsChoosingLook(true)}>
                  <Palette className="size-4" /> Icon and color…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openField("target")}>
                  <Target className="size-4" /> Set target…
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setCollapsed([category.id], false);
                    openField("subcategory");
                  }}
                >
                  <CornerDownRight className="size-4" /> Add subcategory…
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setCategoryKind(category.id, isSavings ? "spend" : "save")}
                >
                  <PiggyBank className="size-4" /> Counts as savings
                  {isSavings && <Check className="ml-auto size-4" aria-label="On" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setCategoryKind(category.id, isTransfer ? "spend" : "transfer")}
                >
                  <ArrowLeftRight className="size-4" /> Counts as transfers
                  {isTransfer && <Check className="ml-auto size-4" aria-label="On" />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {/* Nothing to move by hand while amounts decide the order. */}
                {!isRanked && (
                  <>
                    <DropdownMenuItem disabled={siblingIndex <= 0} onSelect={() => moveBy(-1)}>
                      <ArrowUp className="size-4" /> Move earlier
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={siblingIndex >= siblings.length - 1}
                      onSelect={() => moveBy(1)}
                    >
                      <ArrowDown className="size-4" /> Move later
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setIsConfirmingDelete(true)}
                >
                  <Trash2 className="size-4" /> Delete category…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Figures
            isHeading
            bar={barFor(total)}
            color={`linear-gradient(90deg, ${color}, ${getGradientEnd(color)})`}
            percent={isTransfer ? "" : formatPercent(percentOf(total))}
            target={barFor((target / 100) * income)}
          >
            <Money
              value={total * multiplier}
              className={cn("font-semibold", isNested ? "text-sm" : "text-base tracking-tight")}
            />
          </Figures>
        </div>

        {((isNested ? target > 0 : showsTargets) || mode === "target") && (
          <div className="flex min-h-6 items-center justify-between gap-3 pb-2 pl-(--gutter) pr-[var(--end,1.25rem)] text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              {mode === "target" ? (
                <>
                  <InlineField
                    label="Target percentage"
                    initialValue={String(category.targetPercentage)}
                    inputMode="decimal"
                    className="h-7 w-16"
                    onCommit={(value) => {
                      const parsed = Number(value.replace("%", ""));
                      if (Number.isFinite(parsed)) {
                        updateCategoryTarget(category.id, Math.max(0, Math.min(100, parsed)));
                      }
                    }}
                    onClose={() => setMode("idle")}
                  />
                  % of income
                </>
              ) : showsTargets ? (
                <button
                  type="button"
                  onClick={() => setMode("target")}
                  aria-label={`Edit target percentage for ${category.name}, now ${target}%`}
                  className="rounded underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {target > 0 ? `Target ${target}%` : "Set a target"}
                </button>
              ) : null}
            </span>
            {statusText && (
              <span
                className={cn("truncate tabular-nums", isOverspent && "font-medium text-negative")}
              >
                {statusText}
              </span>
            )}
          </div>
        )}

        {category.kind === "transfer" && (
          <p className="pb-2 pl-(--gutter) pr-4 text-xs text-muted-foreground">
            Moves between your own accounts, so not part of your totals
          </p>
        )}

        {showsTargets && hasChildTargetOverflow(state, category.id) && (
          <p className={"pb-2 pl-(--gutter) pr-4 text-xs text-negative"}>
            Subcategory targets add up to more than {category.targetPercentage}%.
          </p>
        )}

        <AnimatePresence initial={false}>
          {!isExpanded && contents && (
            <Reveal key="contents">
              <p
                className={
                  "-mt-1.5 truncate pb-2.5 pl-(--gutter) pr-4 text-xs text-muted-foreground"
                }
              >
                {contents}
              </p>
            </Reveal>
          )}
        </AnimatePresence>
      </header>

      <AnimatePresence initial={false}>
        {isExpanded && <Reveal key="body">{body}</Reveal>}
      </AnimatePresence>

      {isChoosingLook && (
        <CategoryLookDialog category={category} open onOpenChange={setIsChoosingLook} />
      )}
      <DeleteCategoryDialog
        open={isConfirmingDelete}
        categoryName={category.name}
        itemCount={itemIds.length}
        subcategoryCount={getDescendantCategoryIds(state.categories, category.id).length}
        onCancel={() => setIsConfirmingDelete(false)}
        onConfirm={(behavior, childBehavior) => {
          setIsConfirmingDelete(false);
          deleteCategory(category.id, behavior, childBehavior);
        }}
      />
    </section>
  );
}
