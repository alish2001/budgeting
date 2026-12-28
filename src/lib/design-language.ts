export type DesignLanguage = "cyberpunk" | "delight";

export const DESIGN_LANGUAGE_STORAGE_KEY = "budget-planner-design-language";
export const DEFAULT_DESIGN_LANGUAGE: DesignLanguage = "delight";

const VALID_DESIGN_LANGUAGES: DesignLanguage[] = ["cyberpunk", "delight"];

// Income keeps a dedicated accent (it is not one of the spending categories).
const INCOME_COLOR_BY_LANGUAGE: Record<DesignLanguage, string> = {
  cyberpunk: "#8b5cf6",
  delight: "#2b9fc9",
};

const UNASSIGNED_COLOR_BY_LANGUAGE: Record<DesignLanguage, string> = {
  cyberpunk: "#94a3b8",
  delight: "#9aa3ae",
};

// Ordered palette used to color dynamic categories by position. The first
// three entries intentionally match the legacy Needs / Wants / Savings colors
// so existing budgets look unchanged after the migration.
const CATEGORY_PALETTE_BY_LANGUAGE: Record<DesignLanguage, string[]> = {
  cyberpunk: [
    "#ef4444", // Needs (red)
    "#3b82f6", // Wants (blue)
    "#22c55e", // Savings (green)
    "#f59e0b", // Amber
    "#8b5cf6", // Purple
    "#ec4899", // Pink
    "#06b6d4", // Cyan
    "#84cc16", // Lime
    "#f97316", // Orange
    "#6366f1", // Indigo
    "#14b8a6", // Teal
    "#eab308", // Yellow
  ],
  // Checked for contrast and colour blindness in this order; neighbours touch
  // in the breakdown bar, so keep the order when changing a colour.
  delight: [
    "#6e5ff0", // Needs (iris)
    "#f0607a", // Wants (rose)
    "#0ea5a0", // Savings (teal)
    "#c98516", // Amber
    "#4a86e8", // Azure
    "#6f9e2e", // Leaf
    "#c158c9", // Orchid
    "#e8653a", // Ember
    "#5a72cc", // Indigo
    "#2a9a94", // Sea green
    "#9a5ccf", // Purple
    "#cf6d50", // Terracotta
  ],
};

// Colours an earlier palette saved into plans, by position.
const RETIRED_PALETTE = [
  "#e06c5f", "#4f7fdc", "#2f9f76", "#d49a41", "#8a63d2", "#cc5f9a",
  "#2d9bb2", "#7ea13a", "#d47052", "#5c76c6", "#2f998f", "#9b5fc9",
];

// Where each colour's gradient ends: a lighter neighbour on the colour wheel.
const GRADIENT_ENDS: Record<string, string> = {
  "#6e5ff0": "#a48bff",
  "#f0607a": "#ff9d7e",
  "#0ea5a0": "#4fd6a8",
  "#c98516": "#f2bf4a",
  "#4a86e8": "#5cc0f2",
  "#6f9e2e": "#b3cf52",
  "#c158c9": "#f08ac4",
  "#e8653a": "#f9a653",
  "#ef4444": "#ff8a4c",
  "#3b82f6": "#38c8f8",
  "#22c55e": "#a3e635",
  "#f59e0b": "#fde047",
  "#8b5cf6": "#d58bff",
  "#ec4899": "#ff8fa3",
};

export function getGradientEnd(color: string): string {
  return GRADIENT_ENDS[color] ?? `color-mix(in oklab, ${color} 65%, white)`;
}

export const CATEGORY_PALETTE_LENGTH =
  CATEGORY_PALETTE_BY_LANGUAGE.cyberpunk.length;

export function isDesignLanguage(value: unknown): value is DesignLanguage {
  return VALID_DESIGN_LANGUAGES.includes(value as DesignLanguage);
}

export function normalizeDesignLanguage(value: unknown): DesignLanguage {
  if (isDesignLanguage(value)) {
    return value;
  }

  return DEFAULT_DESIGN_LANGUAGE;
}

export function getIncomeColor(designLanguage: DesignLanguage): string {
  return INCOME_COLOR_BY_LANGUAGE[designLanguage];
}

export function getUnassignedColor(designLanguage: DesignLanguage): string {
  return UNASSIGNED_COLOR_BY_LANGUAGE[designLanguage];
}

export function getCategoryPalette(designLanguage: DesignLanguage): string[] {
  return CATEGORY_PALETTE_BY_LANGUAGE[designLanguage];
}

/** Deterministic category color by ordered position. */
export function getCategoryColorByIndex(
  index: number,
  designLanguage: DesignLanguage = DEFAULT_DESIGN_LANGUAGE,
): string {
  const palette = CATEGORY_PALETTE_BY_LANGUAGE[designLanguage];
  return palette[((index % palette.length) + palette.length) % palette.length];
}

/**
 * Resolve a category's display color. We prefer the live design-language
 * palette (so theme switches restyle every category), falling back to the
 * stored colorToken for custom hues that fall outside the palette.
 *
 * Known tokens remap by their position within their own palette (not by
 * sortOrder, which is sibling-scoped under category hierarchies and would
 * collide across depths).
 */
export function resolveCategoryColor(
  colorToken: string,
  sortIndex: number,
  designLanguage: DesignLanguage,
): string {
  const palette = CATEGORY_PALETTE_BY_LANGUAGE[designLanguage];
  for (const colors of [...Object.values(CATEGORY_PALETTE_BY_LANGUAGE), RETIRED_PALETTE]) {
    const tokenIndex = colors.indexOf(colorToken);
    if (tokenIndex !== -1) {
      return palette[tokenIndex % palette.length];
    }
  }
  return colorToken;
}

/** A longer palette for coloring individual line items within a breakdown. */
export function getItemizedPalette(designLanguage: DesignLanguage): string[] {
  return CATEGORY_PALETTE_BY_LANGUAGE[designLanguage];
}
