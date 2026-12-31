"use client";

import { FIELD_CLASS } from "@/components/dashboard/form-fields";
import { useBudget } from "@/lib/budget-context";
import {
  getCategoriesInTreeOrder,
  getCategoryPathLabel,
  getItemsForCategory,
  getUnassignedItems,
  isBalanceOnly,
} from "@/lib/budget-plan";
import { NOT_SPENDING, TRANSFER, transferWith } from "@/lib/spending";
import { getOwnAccounts } from "@/lib/transfers";
import { cn } from "@/lib/utils";

/** Every place a purchase can go. The phone's own picker keeps long plans easy to scroll. */
export function TargetSelect({
  label,
  value,
  onChange,
  otherSides = [],
  transferLabel = "Transfer to",
  ownAccount,
  isBare = false,
  className,
}: {
  label: string;
  value: string;
  onChange: (target: string) => void;
  /** Lines that could be the same money arriving, or leaving. */
  otherSides?: { value: string; label: string }[];
  transferLabel?: string;
  /** The account it's in, which it can't also be a transfer to. */
  ownAccount?: string;
  /** Without the look of a field, to lie over something else. */
  isBare?: boolean;
  className?: string;
}) {
  const { state } = useBudget();
  const accounts = getOwnAccounts(state).filter(({ id }) => id !== ownAccount);
  const unassigned = getUnassignedItems(state);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={isBare ? className : cn(FIELD_CLASS, "truncate", className)}
    >
      <option value="" disabled>
        Sort into…
      </option>
      {getCategoriesInTreeOrder(state).map(({ category }) => {
        const items = getItemsForCategory(state, category.id).filter(
          (item) => !item.fromPay && !isBalanceOnly(item),
        );
        return (
          <optgroup key={category.id} label={getCategoryPathLabel(state, category.id)}>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option value={category.id}>
              {items.length > 0 ? `Other ${category.name.toLowerCase()}` : category.name}
            </option>
          </optgroup>
        );
      })}
      {unassigned.length > 0 && (
        <optgroup label="Unassigned">
          {unassigned.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Doesn’t count as spending">
        <option value={TRANSFER}>Transfer between my accounts</option>
        <option value={NOT_SPENDING}>Something else</option>
      </optgroup>
      {otherSides.length > 0 && (
        <optgroup label="Same money as">
          {otherSides.map((side) => (
            <option key={side.value} value={side.value}>
              {side.label}
            </option>
          ))}
        </optgroup>
      )}
      {accounts.length > 0 && (
        <optgroup label={transferLabel}>
          {accounts.map(({ id, name }) => (
            <option key={id} value={transferWith(id)}>
              {name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
