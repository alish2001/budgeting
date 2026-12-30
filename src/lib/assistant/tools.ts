import { tool, type InferUITools, type UIMessage } from "ai";
import { z } from "zod";

/**
 * Everything the assistant can do, and nothing else. The server only tells the model
 * about these; the browser runs them (`drive.ts`) through the same functions that the
 * buttons use, so the assistant can never do more than the person looking at it.
 */

const ref = z.string().describe("A reference from the screen or an earlier result, such as i4 or c2");
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).describe("YYYY-MM");
const day = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const name = z.string().min(1).max(80);
const money = z.number().finite().min(0).max(1e9);
const rate = z.number().min(0).max(100);
const yearlyChange = z.number().min(-100).max(30).describe("Percent a year. Leave out for what is usual for its kind");
const assetKind = z.enum(["cash", "invested", "retirement", "home", "vehicle", "other"]);
const list = <Item extends z.ZodType>(item: Item, most = 40) => z.array(item).min(1).max(most);

export const PAGES = ["plan", "flow", "future", "lab", "transactions", "explore"] as const;

/** Which purchases a request is about. */
const purchaseFilter = {
  text: z.string().max(80).optional().describe("Words in the shop's name, its imported category, its kind or a note"),
  from: day.optional(),
  to: day.optional(),
  least: z.number().optional().describe("Smallest amount"),
  most: z.number().optional().describe("Largest amount"),
  in: ref.optional().describe("Only what is sorted into this plan item or category, subcategories included"),
  waiting: z.boolean().optional().describe("Only purchases not sorted into the plan yet"),
};

export const assistantTools = {
  open_page: tool({
    description: "Show a page of the site. Tools that change something already open the right page.",
    inputSchema: z.object({ page: z.enum(PAGES), month: month.optional().describe("For transactions") }),
  }),

  add_items: tool({
    description: "Add income or planned spending to the plan. Not for things owned or owed: use add_assets and add_debts.",
    inputSchema: z.object({
      items: list(z.object({
        name,
        amount: money,
        every: z.enum(["week", "two weeks", "month", "year"]).default("month"),
        to: z.string().max(80).describe('"income", or a category by reference or by the name of one just added'),
      })),
    }),
  }),
  change_items: tool({
    description: "Rename, reprice or move income and planned spending. Give only what changes.",
    inputSchema: z.object({
      changes: list(z.object({
        ref,
        name: name.optional(),
        monthly: money.optional().describe("New amount a month"),
        to: z.string().max(80).optional().describe('The category to move it to, or "none"'),
      })),
    }),
  }),
  add_categories: tool({
    description: "Add categories to the plan, in the order given. One can go inside another added before it.",
    inputSchema: z.object({
      categories: list(z.object({
        name,
        inside: z.string().max(80).optional().describe("Parent category, by reference or name"),
        saving: z.boolean().optional().describe("Money kept rather than spent"),
      })),
    }),
  }),
  change_categories: tool({
    description: "Rename or move categories, mark them as saving, or set a target share of income.",
    inputSchema: z.object({
      changes: list(z.object({
        ref,
        name: name.optional(),
        inside: z.string().max(80).optional().describe('New parent, or "none" for the top level'),
        saving: z.boolean().optional(),
        target: rate.optional().describe("Percent of income"),
      })),
    }),
  }),

  add_assets: tool({
    description: "Add things the person owns, each with its value today.",
    inputSchema: z.object({ assets: list(z.object({ name, kind: assetKind, value: money, yearlyChange: yearlyChange.optional() })) }),
  }),
  change_assets: tool({
    description: "Change things the person owns. Give only what changes.",
    inputSchema: z.object({
      changes: list(z.object({
        ref, name: name.optional(), kind: assetKind.optional(), value: money.optional(), yearlyChange: yearlyChange.optional(),
      })),
    }),
  }),
  add_debts: tool({
    description: "Add what the person owes: loans, mortgages, cards.",
    inputSchema: z.object({
      debts: list(z.object({
        name,
        owed: money,
        interest: rate.describe("Percent a year"),
        monthly: money.describe("Payment a month. 0 when not known"),
        to: z.string().max(80).optional().describe("Category for the payment. Leave out to use the usual one"),
      })),
    }),
  }),
  change_debts: tool({
    description: "Change what is owed. Give only what changes.",
    inputSchema: z.object({
      changes: list(z.object({
        ref, name: name.optional(), owed: money.optional(), interest: rate.optional(), monthly: money.optional(),
      })),
    }),
  }),

  remove: tool({
    description:
      "Remove income, planned spending, categories, assets, debts, Lab scenarios or purchases. The person is asked first, by the site itself, so don't ask as well. Put everything in one call.",
    inputSchema: z.object({ refs: list(ref, 200) }),
  }),

  find_purchases: tool({
    description:
      "Search and add up real purchases. Always use this for questions about spending: totals come back exact, so never add rows up yourself.",
    inputSchema: z.object({
      ...purchaseFilter,
      group: z.enum(["none", "shop", "month", "place", "kind"]).default("none")
        .describe("Totals by shop, month, place in the plan, or kind. none lists purchases, largest first"),
      show: z.number().int().min(1).max(100).default(20).describe("How many rows"),
    }),
  }),
  sort_purchases: tool({
    description: "Put purchases where they belong in the plan. Several destinations can go in one call.",
    inputSchema: z.object({
      moves: list(z.object({
        shops: z.array(z.string().max(120)).max(200).optional().describe("Shops exactly as find_purchases names them: all their purchases, now and later"),
        purchases: z.array(ref).max(200).optional().describe("Only these purchases"),
        to: z.string().max(80).describe('A plan item or category by reference or name, or "not spending" for transfers and card payments'),
      })),
    }),
  }),

  list_shops: tool({
    description:
      "Shops with what Explore knows about them, largest first. Ask for the ones without a description, describe them with describe_shops, and repeat until none are left.",
    inputSchema: z.object({
      without: z.boolean().default(true).describe("Only shops nobody has described yet"),
      show: z.number().int().min(1).max(60).default(40),
    }),
  }),
  describe_shops: tool({
    description:
      "Say what kind of spending each shop is, for Explore. Reuse the same words for the same kinds, starting with those already in use.",
    inputSchema: z.object({
      shops: list(z.object({
        shop: z.string().max(120).describe("As list_shops names it"),
        name: name.describe("A tidy name, such as Tim Hortons"),
        kind: z.array(z.string().min(1).max(40)).min(1).max(4).describe('From broad to narrow: ["Food", "Eating out", "Coffee"]'),
        need: z.enum(["Need", "Want", "Saving"]).optional(),
        unsure: z.boolean().optional().describe("A guess"),
      }), 60),
    }),
  }),
  explore: tool({
    description: "Show purchases in Explore, zoomed in on one kind.",
    inputSchema: z.object({
      kind: z.array(z.string().max(80)).max(5).default([]).describe("Where to zoom, from broad to narrow. Empty for everything"),
      look: z.enum(["bubbles", "streams", "categories"]).optional(),
    }),
  }),

  try_in_lab: tool({
    description:
      'Play a decision through in Lab, in front of the person: "Can I buy this?", a home, a car, a raise, a new monthly cost. Returns what it does to their money. Needs a price: ask when there is none.',
    inputSchema: z.object({
      name,
      kind: z.enum(["purchase", "car", "home", "monthly change", "one-off"]),
      amount: z.number().finite().min(-1e9).max(1e9)
        .describe("Price of a purchase, car or home. For a monthly change or a one-off: positive when money comes in, negative when it goes out"),
      month: month.optional().describe("When. Leave out for next month"),
      loan: z.object({
        down: money.describe("Paid up front"),
        interest: rate.optional().describe("Percent a year. Leave out for a usual rate"),
        months: z.number().int().min(1).max(480),
      }).optional().describe("Leave out when paid in full. A home always has one"),
      monthlyCosts: money.optional().describe("Insurance, upkeep, tax"),
      monthlySavings: money.optional().describe("What it replaces, such as rent"),
      keep: z.boolean().default(false).describe("Save it in Lab. Otherwise the person decides"),
    }),
  }),

  look_ahead: tool({
    description: "Projected net worth at some points in time, in today's dollars, from the plan, assets and debts. Shows Future.",
    inputSchema: z.object({ years: list(z.number().min(1).max(50), 8) }),
  }),

  undo: tool({
    description: "Undo the last change on the site.",
    inputSchema: z.object({}),
  }),
};

export type AssistantTools = typeof assistantTools;
export type ToolName = keyof AssistantTools;
export type ToolInput<Name extends ToolName> = InferUITools<AssistantTools>[Name]["input"];

/** What a tool says back: `did` is shown to the person, the rest is for the model. */
export interface ToolResult {
  did: string;
  [detail: string]: unknown;
}

export interface MessageDetails {
  /** What was on the site when it was sent. */
  screen?: string;
  /** The step that Undo takes back. Stays in the browser. */
  run?: string;
}

export type AssistantMessage = UIMessage<MessageDetails, never, {
  [Name in ToolName]: { input: InferUITools<AssistantTools>[Name]["input"]; output: ToolResult };
}>;
