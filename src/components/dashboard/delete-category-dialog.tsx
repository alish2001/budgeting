"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function DeleteCategoryDialog({
  open,
  categoryName,
  itemCount,
  subcategoryCount,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  categoryName: string;
  itemCount: number;
  subcategoryCount: number;
  onCancel: () => void;
  onConfirm: (
    behavior: "keep" | "delete",
    childBehavior: "promote" | "delete-subtree",
  ) => void;
}) {
  const [childBehavior, setChildBehavior] = useState<"promote" | "delete-subtree">("promote");

  const handleCancel = () => {
    setChildBehavior("promote");
    onCancel();
  };

  const handleConfirm = (behavior: "keep" | "delete") => {
    const chosen = childBehavior;
    setChildBehavior("promote");
    onConfirm(behavior, chosen);
  };

  const hasChildren = subcategoryCount > 0;
  const hasItems = itemCount > 0;
  const itemsLabel = `${itemCount} item${itemCount === 1 ? "" : "s"}`;
  const subcategoriesLabel = `${subcategoryCount} ${subcategoryCount === 1 ? "subcategory" : "subcategories"}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleCancel()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Delete “{categoryName}”?</DialogTitle>
          <DialogDescription>
            {hasItems && hasChildren
              ? `This category has ${itemsLabel} and ${subcategoriesLabel}.`
              : hasItems
              ? `This category has ${itemsLabel}. Choose what to do with them.`
              : hasChildren
              ? `This category has ${subcategoriesLabel}.`
              : "This category has no items."}
          </DialogDescription>
        </DialogHeader>

        {hasChildren && (
          <div className="space-y-2" role="radiogroup" aria-label="What happens to subcategories">
            <button
              type="button"
              role="radio"
              aria-checked={childBehavior === "promote"}
              onClick={() => setChildBehavior("promote")}
              className={`w-full text-left rounded-lg border p-3 text-sm transition-colors ${
                childBehavior === "promote"
                  ? "border-ring bg-accent/50"
                  : "border-border hover:bg-muted/50"
              }`}
            >
              <span className="font-medium">Promote subcategories up a level</span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                They keep their items and move to where “{categoryName}” was.
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={childBehavior === "delete-subtree"}
              onClick={() => setChildBehavior("delete-subtree")}
              className={`w-full text-left rounded-lg border p-3 text-sm transition-colors ${
                childBehavior === "delete-subtree"
                  ? "border-destructive bg-destructive/10"
                  : "border-border hover:bg-muted/50"
              }`}
            >
              <span className="font-medium">Delete the whole subtree</span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                All {subcategoryCount === 1 ? "1 subcategory is" : `${subcategoryCount} subcategories are`} deleted; the item choice below applies to their items too.
              </span>
            </button>
          </div>
        )}

        <DialogFooter className="sm:flex-col sm:items-stretch sm:gap-2">
          {hasItems || hasChildren ? (
            <>
              <Button onClick={() => handleConfirm("keep")}>
                Delete category, keep items as Unassigned
              </Button>
              <Button variant="destructive" onClick={() => handleConfirm("delete")}>
                Delete category and its items
              </Button>
              <Button variant="outline" onClick={handleCancel}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button variant="destructive" onClick={() => handleConfirm("delete")}>
                Delete category
              </Button>
              <Button variant="outline" onClick={handleCancel}>
                Cancel
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
