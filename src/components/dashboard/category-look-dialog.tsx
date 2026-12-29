"use client";

import { Check } from "lucide-react";
import { CategoryGlyph, IconTile } from "@/components/dashboard/category-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import {
  CATEGORY_ICON_IDS,
  getCategoryIcon,
  getCategoryIconLabel,
  isCategoryIconId,
} from "@/lib/category-icons";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getCategoryPalette, resolveCategoryColor } from "@/lib/design-language";
import type { BudgetCategory } from "@/types/budget";
import { cn } from "@/lib/utils";

const COLOR_NAMES: Record<string, string> = {
  "#6e5ff0": "Iris",
  "#f0607a": "Rose",
  "#0ea5a0": "Teal",
  "#c98516": "Amber",
  "#4a86e8": "Azure",
  "#6f9e2e": "Leaf",
  "#c158c9": "Orchid",
  "#e8653a": "Ember",
  "#5a72cc": "Indigo",
  "#2a9a94": "Sea green",
  "#9a5ccf": "Purple",
  "#cf6d50": "Terracotta",
  "#ef4444": "Red",
  "#3b82f6": "Blue",
  "#22c55e": "Green",
  "#f59e0b": "Amber",
  "#8b5cf6": "Purple",
  "#ec4899": "Pink",
  "#06b6d4": "Cyan",
  "#84cc16": "Lime",
  "#f97316": "Orange",
  "#6366f1": "Indigo",
  "#14b8a6": "Teal",
  "#eab308": "Yellow",
};

interface CategoryLookDialogProps {
  category: BudgetCategory;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Choices apply at once, so the plan behind shows them; there is nothing to save. */
export function CategoryLookDialog({ category, open, onOpenChange }: CategoryLookDialogProps) {
  const { updateCategoryLook } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const color = resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage);
  const icon = getCategoryIcon(category);
  const isChosen = isCategoryIconId(category.icon);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="flex-row items-center gap-3 pr-6 text-left">
          <IconTile color={color} className="size-10 rounded-xl [&_svg]:size-5">
            <CategoryGlyph id={icon} />
          </IconTile>
          <div className="min-w-0">
            <DialogTitle className="truncate py-0.5">{category.name}</DialogTitle>
            <DialogDescription>
              {isChosen ? "You picked this icon." : "The icon follows the name until you pick one."}
            </DialogDescription>
          </div>
        </DialogHeader>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">Color</legend>
          <div className="grid grid-cols-6 sm:grid-cols-12">
            {getCategoryPalette(designLanguage).map((swatch) => (
              <label
                key={swatch}
                className="relative flex h-11 cursor-pointer items-center justify-center"
              >
                <input
                  type="radio"
                  name="category-color"
                  className="peer sr-only"
                  aria-label={COLOR_NAMES[swatch] ?? swatch}
                  checked={swatch === color}
                  onChange={() => updateCategoryLook(category.id, { colorToken: swatch })}
                />
                <span
                  className="flex size-7 items-center justify-center rounded-full text-white outline-2 outline-offset-2 outline-transparent transition-transform hover:scale-110 peer-focus-visible:outline-ring motion-reduce:transform-none"
                  style={{ backgroundColor: swatch }}
                >
                  {swatch === color && <Check aria-hidden="true" className="size-4" />}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-1 text-sm font-medium">Icon</legend>
          <div className="grid grid-cols-6 sm:grid-cols-8">
            {CATEGORY_ICON_IDS.map((id) => (
              <label
                key={id}
                title={getCategoryIconLabel(id)}
                className="relative cursor-pointer p-0.5"
              >
                <input
                  type="radio"
                  name="category-icon"
                  className="peer sr-only"
                  aria-label={getCategoryIconLabel(id)}
                  checked={id === icon}
                  onChange={() => updateCategoryLook(category.id, { icon: id })}
                />
                <span
                  className={cn(
                    "flex h-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                  )}
                  style={
                    id === icon
                      ? { color, background: `color-mix(in oklab, ${color} 20%, transparent)` }
                      : undefined
                  }
                >
                  <CategoryGlyph id={id} className="size-5" />
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center justify-end gap-2">
          {isChosen && (
            <Button
              variant="ghost"
              size="sm"
              className="mr-auto -ml-2 font-normal text-muted-foreground"
              onClick={() => updateCategoryLook(category.id, { icon: undefined })}
            >
              Match the name instead
            </Button>
          )}
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
