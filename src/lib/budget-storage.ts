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
