// Here rather than in budget-context.tsx so that server code can read it too.
export const CURRENT_PLAN_STORAGE_KEY = "oversight-current-plan-v3";

/**
 * Generate a human-readable auto name for a budget.
 */
export function generateBudgetName(): string {
  const now = new Date();
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  };
  return `Budget - ${now.toLocaleString("en-US", options)}`;
}

/** A name someone gave their plan, not one made up by `generateBudgetName`. */
export function getChosenName(name: string | undefined): string | undefined {
  return name?.startsWith("Budget - ") ? undefined : name;
}

export function getBudgetNameOrDefault(name: string | undefined, fallback?: string): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed) return trimmed;

  const fallbackTrimmed = typeof fallback === "string" ? fallback.trim() : "";
  if (fallbackTrimmed) return fallbackTrimmed;

  return generateBudgetName();
}

/**
 * Format a date string for display.
 */
export function formatBudgetDate(dateString: string): string {
  const date = new Date(dateString);
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  };
  return date.toLocaleString("en-US", options);
}
