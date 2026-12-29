"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CornerDownRight,
  GripVertical,
  MoreHorizontal,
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
import { LedgerRow, Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import type { BudgetCategory } from "@/types/budget";
import { useBudget } from "@/lib/budget-context";
import {
  getChildCategories,
  getDescendantCategoryIds,
  getItemsForCategory,
  isBalanceOnly,
  getTotalForCategory,
  areTargetsShown,
  hasChildTargetOverflow,
  isSavingsCategory,
} from "@/lib/budget-plan";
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
  onCommit,
  onClose,
  className,
}: {
  label: string;
  initialValue: string;
  placeholder?: string;
  inputMode?: "decimal";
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
      onChange={(event) => setValue(event.target.value)}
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
  const [isExpanded, setIsExpanded] = useState(true);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  const isNested = depth > 0;
  const kindLabel = isNested ? "subcategory" : "category";
  const multiplier = period === "year" ? 12 : 1;
  const color = resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage);
  const items = getItemsForCategory(state, category.id).filter((item) => !isBalanceOnly(item));
  const children = getChildCategories(state, category.id);
  const total = getSubtreeTotalForCategory(category.id);
  const directTotal = getTotalForCategory(state, category.id);
  const largest = Math.max(...items.map((item) => item.amount), 1);
  const income = getTotalIncome();
  const share = income > 0 ? (total / income) * 100 : 0;
  const showsTargets = areTargetsShown(state);
  const target = showsTargets ? getEffectiveTargetForCategory(category.id) : 0;
  const isSavings = isSavingsCategory(state, category.id);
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
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: `cat:${category.id}`,
    data: { type: "category", categoryId: category.id },
  });

  const statusText =
    target <= 0 || income <= 0
      ? null
      : isOnTarget
        ? "On target"
        : `${formatMoney(Math.round(Math.abs(gap) * multiplier))} ${
            gap > 0 ? (isSavings ? "to go" : "to spare") : isSavings ? "ahead" : "over"
          }`;

  const body = (
    <div className={cn(isNested ? "pb-1 pl-3" : "flex flex-1 flex-col")}>
      {children.length > 0 && (
        <div className="space-y-1 pb-1">
          {children.map((child) => (
            <CategorySection key={child.id} category={child} depth={depth + 1} />
          ))}
        </div>
      )}

      {mode === "subcategory" && (
        <div className="flex items-center gap-2 px-2.5 py-1">
          <CornerDownRight className="size-4 text-muted-foreground" aria-hidden="true" />
          <InlineField
            label="New subcategory name"
            initialValue=""
            placeholder="Subcategory name…"
            className="flex-1"
            onCommit={(name) => addCategory(name, { parentCategoryId: category.id })}
            onClose={() => setMode("idle")}
          />
        </div>
      )}

      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <AnimatePresence initial={false}>
          {items.map((item) => (
            <Reveal key={item.id}>
              <LedgerRow item={item} color={color} weight={item.amount / largest} />
            </Reveal>
          ))}
        </AnimatePresence>
      </SortableContext>

      <QuickEntry
        isRow
        label={`Add to ${category.name}`}
        data-tour="expense"
        placeholder={
          items.length === 0 && children.length === 0
            ? exampleFor(category.name)
            : "Add…"
        }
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
      style={{
        opacity: isDragging ? 0.35 : 1,
        boxShadow:
          isOver || isHighlighted ? `inset 0 0 0 2px ${color}` : "inset 0 0 0 2px transparent",
      }}
      className={cn(
        "relative transition-[box-shadow,opacity] duration-150",
        isNested ? "rounded-xl bg-muted/40" : "flex h-full scroll-mt-20 flex-col bg-card p-4 sm:p-6",
      )}
    >
      <header className={cn("group/head relative", isNested ? "px-2.5 py-1.5" : "pb-4")}>
        <button
          type="button"
          aria-label={`Drag ${category.name} ${kindLabel}`}
          className={cn(
            "absolute flex w-5 cursor-grab touch-none items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/head:opacity-100 active:cursor-grabbing pointer-coarse:hidden",
            isNested ? "-left-3 top-2 h-7" : "-left-5 top-0 h-8",
          )}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" />
        </button>

        <div className="flex items-center gap-2">
          {isNested ? (
            <button
              type="button"
              onClick={() => setIsExpanded((current) => !current)}
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? "Collapse" : "Expand"} ${category.name}`}
              className="-ml-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-10"
            >
              <ChevronDown className={cn("size-4 transition-transform duration-200", !isExpanded && "-rotate-90")} />
            </button>
          ) : (
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
          )}

          <div className="min-w-0 flex-1">
            {mode === "rename" ? (
              <InlineField
                label="Category name"
                initialValue={category.name}
                className="w-full max-w-56"
                onCommit={(name) => renameCategory(category.id, name)}
                onClose={() => setMode("idle")}
              />
            ) : (
              <h2 className={cn("min-w-0 font-semibold", isNested ? "text-sm" : "text-base")}>
                <button
                  type="button"
                  onClick={() => setMode("rename")}
                  aria-label={`Rename ${category.name}`}
                  className="max-w-full truncate rounded outline-none hover:underline hover:decoration-dotted hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {category.name}
                </button>
              </h2>
            )}
          </div>

          <Money
            value={total * multiplier}
            className={cn("shrink-0 font-semibold tabular-nums", isNested ? "text-sm" : "text-xl tracking-tight")}
          />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`${category.name} options`}
                className="-mr-2 text-muted-foreground pointer-coarse:size-11"
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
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
              <DropdownMenuItem onSelect={() => openField("target")}>
                <Target className="size-4" /> Set target…
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setIsExpanded(true);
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
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={siblingIndex <= 0} onSelect={() => moveBy(-1)}>
                <ArrowLeft className="size-4" /> Move earlier
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={siblingIndex >= siblings.length - 1}
                onSelect={() => moveBy(1)}
              >
                <ArrowRight className="size-4" /> Move later
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => setIsConfirmingDelete(true)}
              >
                <Trash2 className="size-4" /> Delete category…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {((isNested ? target > 0 : showsTargets || income > 0) || mode === "target") && (
          <div
            className={cn(
              "flex min-h-6 items-center justify-between gap-3 text-xs text-muted-foreground",
              isNested ? "pl-7" : "pl-[1.125rem]",
            )}
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              {income > 0 && (
                <span className="tabular-nums">
                  {formatPercent(share)}
                  {!showsTargets && mode !== "target" && " of income"}
                </span>
              )}
              {income > 0 && (showsTargets || mode === "target") && <span aria-hidden="true">/</span>}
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
              <span className={cn("truncate tabular-nums", isOverspent && "font-medium text-negative")}>
                {statusText}
              </span>
            )}
          </div>
        )}

        {showsTargets && hasChildTargetOverflow(state, category.id) && (
          <p className={cn("text-xs text-negative", isNested ? "pl-7" : "pl-[1.125rem]")}>
            Subcategory targets add up to more than {category.targetPercentage}%.
          </p>
        )}
        {total > directTotal && !isNested && (
          <p className="pl-[1.125rem] text-xs text-muted-foreground">
            Direct: {formatMoney(directTotal)} · Subcategories: {formatMoney(total - directTotal)}
          </p>
        )}

        {!isNested && (
          <div className="relative mt-2.5 h-1 rounded-full bg-muted" aria-hidden="true">
            <div className="absolute inset-0 overflow-hidden rounded-full">
              <motion.div
                className="h-full w-full rounded-full"
                style={{
                  background: `linear-gradient(90deg, ${color}, ${getGradientEnd(color)})`,
                  originX: 0,
                }}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: Math.min(share, 100) / 100 }}
                transition={{ type: "spring", stiffness: 260, damping: 32 }}
              />
            </div>
            {target > 0 && (
              <div
                className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
                style={{ left: `calc(${Math.min(target, 100)}% - 1px)` }}
              />
            )}
          </div>
        )}
      </header>

      {isNested ? (
        <AnimatePresence initial={false}>{isExpanded && <Reveal key="body">{body}</Reveal>}</AnimatePresence>
      ) : (
        body
      )}

      <DeleteCategoryDialog
        open={isConfirmingDelete}
        categoryName={category.name}
        itemCount={items.length}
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
