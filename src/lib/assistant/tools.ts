import { tool, type InferUITools, type UIMessage } from "ai";
import { z } from "zod";
import { LAB_REQUEST_KINDS } from "@/lib/lab-request";
import { toBriefAnswer, type Answer } from "@/lib/assistant/look";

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

export const PAGES = ["plan", "flow", "future", "lab", "overview", "rewind"] as const;

/** Which purchases a question is about. */
const purchaseFilter = {
  text: z.string().max(80).optional().describe("Words in the shop's name, its kind, its imported category or a note. For one topic, one word works best"),
  from: day.optional(),
  to: day.optional(),
  least: z.number().optional().describe("Smallest amount"),
  most: z.number().optional().describe("Largest amount"),
  in: ref.optional().describe("Only what is sorted into this plan item or category, subcategories included"),
  need: z.enum(["Need", "Want", "Saving"]).optional(),
  waiting: z.boolean().optional().describe("Only purchases not sorted into the plan yet"),
  undescribed: z.boolean().optional().describe("Only shops without a kind yet"),
};


const pastDay = z.string().regex(/^(19|20)\d{2}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
/** Something bought, borrowed or traded before today. Flat, like a change to the plan. */
const pastEntry = z.object({
  ref: ref.optional().describe("What to add to, such as p2. What is there stays, and what you give is added or replaces it. Leave out only for something that isn't there yet"),
  what: z.enum(["home", "car", "thing", "loan", "line of credit", "stock", "coin"]).optional().describe("For something new. A loan for a home or car goes in the loan of that home or car"),
  name: name.optional().describe("Not for stocks and coins"),
  on: pastDay.optional().describe("When it was bought, or the loan began"),
  price: money.optional().describe("What a home, car or thing cost"),
  worthNow: money.optional(),
  sold: z.object({ on: pastDay, price: money }).optional(),
  loan: z.object({
    borrowed: money.optional().describe("At the start. Leave out when it's the price less what was put down"),
    down: money.optional(),
    interest: rate.optional().describe("Percent a year, when it's known. Left out, it's worked out from borrowed, months and payment"),
    months: z.number().int().min(1).max(600).optional().describe("The whole term"),
    payment: money.optional().describe("Each regular payment, when it's known"),
    every: z.enum(["month", "half month", "two weeks", "week"]).optional(),
    events: z.array(z.object({
      what: z.enum(["lump sum", "paid off", "borrowed more", "balance", "new interest", "new payment"]),
      on: pastDay,
      amount: money.optional().describe("Not for paid off. balance: what was owed that day"),
    })).max(200).optional(),
  }).optional(),
  loanRef: ref.optional().describe("For a home or car whose loan is listed by itself: that loan's reference, such as p3. Give loan as well, with what is known about it"),
  paidBy: ref.optional().describe("What pays the loan each month: the plan item that is its payment already (i3), or the category to add it to (c2). Leave out when it's a debt with a payment in the plan"),
  ticker: z.string().max(15).optional(),
  account: z.string().max(80).optional().describe("Where shares or coins are held"),
  currency: z.enum(["USD", "CAD"]).optional().describe("Of the prices of shares or coins"),
  trades: z.array(z.object({ do: z.enum(["buy", "sell"]), on: pastDay, units: z.number().positive().max(1e12), price: money.optional().describe("Of one") })).max(150).optional(),
});

const loan = z.object({
  down: money.describe("Paid up front"),
  interest: rate.optional().describe("Percent a year. Leave out for a usual rate"),
  months: z.number().int().min(1).max(480),
});

/** RSUs and the like. */
const stock = z.object({
  shares: z.number().positive().max(1e9).optional().describe("In all, over the whole grant"),
  price: money.optional().describe("What one share is worth today. Leave out for a ticker, to have it looked up"),
  usd: z.boolean().optional().describe("The price is in US dollars"),
  start: month.optional().describe("When vesting began or begins. Leave out for this month"),
  over: z.number().int().min(1).max(240).optional().describe("Months until the last shares vest: 48 for four years"),
  every: z.number().int().min(1).max(60).optional().describe("Months between vests: 3 for quarterly"),
  cliff: z.number().int().min(0).max(240).optional().describe("Months before the first vest: 12 for a one-year cliff. 0 for none"),
  private: z.boolean().optional().describe("A private company, so there is nothing to sell yet"),
});

/** One line of a change. Flat on purpose: every provider reads it, and small models get it right. */
const planChange = z.object({
  do: z.enum(["add", "change", "remove"]),
  what: z.enum(["income", "spending", "category", "asset", "debt", "stock"]).optional().describe("For add"),
  ref: ref.optional().describe("For change and remove"),
  name: name.optional(),
  amount: money.optional().describe("Income or spending: how much each time. Asset: what it's worth today. Debt: what is still owed"),
  every: z.enum(["week", "two weeks", "month", "year"]).optional().describe("Income and spending. Leave out for a month"),
  in: z.string().max(80).optional().describe('The category it goes in, or the parent of a category: a reference, or the name of one added in the same call. "none" for no category or the top level'),
  kind: assetKind.optional().describe("Asset"),
  yearlyChange: yearlyChange.optional(),
  interest: rate.optional().describe("Debt, percent a year"),
  payment: money.optional().describe("Debt, paid each month. 0 when not known"),
  saving: z.boolean().optional().describe("Category whose money is kept rather than spent"),
  target: rate.optional().describe("Category, percent of income"),
  stock: stock.optional().describe("With what: stock, for shares that vest on top of a salary, such as RSUs. name is the company or ticker, in is the salary when there are several"),
});

export const purchaseQuery = z.object({
  ...purchaseFilter,
  group: z.enum(["none", "shop", "month", "category", "place", "kind", "detail", "need"]).optional()
    .describe("One row for each shop, month, plan category (category: top level, place: the exact spot), kind of spending (kind: broad, such as Food; detail: such as Food › Coffee), or need/want/saving. Leave out for the purchases themselves, largest first"),
  show: z.number().int().min(1).max(150).optional().describe("Most rows to return. Usually 12 is plenty"),
  skip: z.number().int().min(0).max(100_000).optional().describe("Rows to pass over, for the next ones after a result with notShown"),
  present: z.object({
    title: z.string().min(1).max(60).describe('Such as "What you spend a month"'),
    as: z.enum(["breakdown", "usual month"]).describe("breakdown: a bar for each row. usual month: this month's line inside the range that months usually fall in"),
  }).optional().describe("Put the result on the Plan page as a picture, for questions worth looking at. At most one of the queries"),
});

export const assistantTools = {
  show: tool({
    description:
      "Take the person to a page. Overview lists real purchases and shows net worth over time. Flow draws the plan, or with side actual what was really spent: give a kind to zoom in on it. Rewind shows net worth on any past day: give the day, and it goes there and returns what there was, and what made the difference since another day. The other tools open the right page by themselves, so never call this before them.",
    inputSchema: z.object({
      page: z.enum(PAGES),
      range: z.string().max(24).optional().describe("Overview and actual flow, which days: 2026-11, 2026, 3m for the last three months, 2026-10-05..2026-11-20, or all. Leave out to keep what's there"),
      list: z.enum(["recent", "category"]).optional().describe("Overview: newest first, or by category"),
      side: z.enum(["planned", "actual"]).optional().describe("Flow"),
      kind: z.array(z.string().max(80)).max(5).optional().describe('Actual flow: where to zoom, from broad to narrow, such as ["Food", "Coffee"]'),
      look: z.enum(["bubbles", "streams", "categories"]).optional().describe("Actual flow"),
      day: day.optional().describe("Rewind: the day to go to. Leave out for the day it shows, which is today at first"),
      since: day.optional().describe("Rewind: the earlier day to compare with. Leave out for a year before"),
    }),
  }),

  change_plan: tool({
    description:
      "Add, change or remove anything the person earns, plans to spend, owns or owes, and their categories. Put every change of a request in one call, in any order and mix. For change, give only what changes. remove also takes Lab scenarios (s…) and purchases (t…); the site asks the person before removing, so don't ask as well.",
    inputSchema: z.object({ changes: list(planChange, 200) }),
  }),

  query_purchases: tool({
    description:
      "Answer questions about real purchases. Sums, averages and counts come back exact. Ask everything you need as several queries in one call. Always use this for what was really spent; the plan on the screen is only what was planned.",
    inputSchema: z.object({
      queries: list(purchaseQuery, 8).optional(),
      transfers: z.boolean().optional().describe("Check moves between the person's own accounts: two sides that fit each other, ones that could be moves, and ones not marked yet"),
    }),
    // The chat draws all of it; the model gets by on much less
    toModelOutput: ({ output }) => {
      const { answers, ...rest } = output as ToolResult & { answers?: Answer[] };
      return { type: "json", value: JSON.parse(JSON.stringify({ ...rest, ...(answers && { answers: answers.map(toBriefAnswer) }) })) };
    },
  }),

  organize_purchases: tool({
    description:
      "Sort purchases into the plan and say what kind of spending shops are. Work in big groups: many shops that belong together, in one entry. Also covers later purchases from the same shops, and puts the two sides of a transfer together.",
    inputSchema: z.object({
      groups: list(z.object({
        shops: z.array(z.string().max(120)).max(300).optional().describe("References (h1, h2) from query_purchases with group shop"),
        purchases: z.array(ref).max(200).optional().describe("Only these purchases (t1), when they differ from the rest of the shop"),
        to: z.string().max(80).optional().describe('Where they go in the plan: a category or item, by reference or name. "transfer" for credit card payments and moves between own accounts. "not spending" for pay and anything else to leave out'),
        everything: z.boolean().optional().describe("Also move purchases that somebody put elsewhere by hand. Only when the person asks for all of them"),
        account: z.string().max(80).optional().describe('With to "transfer": the account or debt on the other side, by reference or name, when it is known and isn\'t in the purchases itself'),
        kind: z.array(z.string().min(1).max(40)).min(1).max(4).optional().describe('What it is, from broad to narrow: ["Food", "Eating out", "Coffee"]. Reuse the words already in use'),
        need: z.enum(["Need", "Want", "Saving"]).optional().describe("Goes with kind"),
        unsure: z.boolean().optional().describe("A guess"),
      }), 80).optional(),
      linkTransfers: z.boolean().optional().describe("Link every two sides that query_purchases with transfers found to fit only each other"),
      links: z.array(z.array(ref).min(2).max(4)).max(100).optional().describe("Lines (t1) that are one move, for the ones that weren't certain and the person confirmed or that are plainly right"),
      names: z.array(z.object({ shop: z.string().max(120), name })).max(150).optional().describe("Tidy names for shops that read badly, such as Tim Hortons"),
    }),
  }),

  read_file: tool({
    description:
      "Read a file the person attached (f1). Gives numbered lines, or what a picture shows, a part at a time: go on from next. A bank export that the screen calls purchases needs no reading: add_purchases takes it as it is.",
    inputSchema: z.object({
      file: ref,
      from: z.number().int().min(1).max(1_000_000).optional().describe("First line, or page of a scan. Leave out for the start"),
      find: z.string().max(80).optional().describe("Only lines with all of these words, for one fact in a long file"),
    }),
    toModelOutput: ({ output }) => {
      const { pictures = [], ...rest } = output as ToolResult & { pictures?: { data: string }[] };
      const value = JSON.parse(JSON.stringify(rest));
      if (pictures.length === 0) return { type: "json", value };
      return {
        type: "content",
        value: [{ type: "text", text: JSON.stringify(value) }, ...pictures.map(({ data }) => ({ type: "file" as const, mediaType: "image/jpeg", data: { type: "data" as const, data } }))],
      };
    },
  }),

  add_purchases: tool({
    description:
      "Add real purchases to Overview: a whole bank export by its reference, or lines you read in a statement, a receipt or the person's message. Leaves out what is there already, and sorts shops it knows. Returns totals to compare with the statement.",
    inputSchema: z.object({
      file: ref.optional().describe("Where they come from, also with lines. Without lines, the whole bank export is added"),
      swap: z.boolean().optional().describe("Only for a bank export whose money in and out on the screen are plainly the wrong way round"),
      lines: z.array(z.object({
        on: day,
        shop: z.string().min(1).max(120).describe("As printed, without reference numbers"),
        amount: z.number().positive().max(1e9),
        in: z.boolean().optional().describe("Money that came in: pay, a refund, a payment to the card"),
      })).max(150).optional().describe("More than 150: the rest in a next call"),
    }),
  }),

  calculate: tool({
    description:
      "Exact maths. Use it for any sum you can't read straight from a result, several in one call. A step can use the names of earlier steps.",
    inputSchema: z.object({
      steps: list(z.object({
        name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/i).describe("One word, such as yearly"),
        formula: z.string().min(1).max(400).describe(
          "Numbers, + - * / ^ ( ), min, max, sum, avg, round(x, decimals), abs, payment(owed, percent a year, months) for a loan's monthly payment, grow(amount, percent a year, years)",
        ),
      }), 30),
    }),
  }),

  try_in_lab: tool({
    description:
      'Play a decision through in Lab, in front of the person: "Can I buy this?", "What if I got…", a home, a car, a raise, a new monthly cost, company stock reaching a price or listing, more stock that vests (a refresher). Works out Canadian tax on a raise and on stock. Returns what it does to their money. Use the usual price of a well-known product and say that you assumed it; ask only when you have no idea of the price.',
    inputSchema: z.object({
      name,
      kind: z.enum(LAB_REQUEST_KINDS),
      amount: z.number().finite().min(-1e9).max(1e9)
        .describe("Price of a purchase, car or home. For a monthly change or a one-off: positive when money comes in, negative when it goes out. Raise: percent, negative for a pay cut. New salary: a year, before tax. Company stock: the price each share reaches. Stock grant: what a share is worth today"),
      month: month.optional().describe("When. Leave out for next month"),
      loan: loan.optional().describe("Leave out when paid in full. A home always has one"),
      monthlyCosts: money.optional().describe("Insurance, upkeep, tax, a subscription it needs"),
      monthlySavings: money.optional().describe("What it replaces, such as rent"),
      shares: z.object({
        count: z.number().positive().max(1e9),
        cost: money.optional().describe("What each cost, or an option's exercise price. 0 when they came for nothing"),
        holds: z.enum(["shares", "options", "units"]).optional().describe("units: RSUs that have yet to vest"),
      }).optional().describe("For company stock; ask when the person hasn't said how many"),
      stock: stock.omit({ price: true, start: true, private: true }).optional().describe("For a stock grant. Leave out what wasn't said: it follows the grant they already have"),
      keep: z.boolean().optional().describe("Save it in Lab. Otherwise the person decides"),
    }),
  }),

  change_past: tool({
    description:
      "What happened before today to what is owned and owed, for Rewind (net worth on any past day). The same homes, cars and loans as in Plan and Future: homes, cars, loans with lump sums and balances, lines of credit, shares and coins bought and sold. look lists what is there, sold and paid off included; do that first. read gives all that is known about some. The site shows what you read and asks before it saves or removes, so don't ask as well. undo doesn't cover this.",
    inputSchema: z.object({
      look: z.boolean().optional(),
      read: z.array(ref).max(20).optional(),
      save: z.array(pastEntry).max(40).optional().describe("Everything from one report or statement in one call. More than 150 trades of one share: the rest in a next call, with its ref"),
      join: z.array(z.object({ one: ref, other: ref })).max(20).optional().describe("Two entries that are the same home, car, thing or loan. They become one. By itself, without save or remove"),
      remove: z.array(ref).max(40).optional(),
    }),
  }),

  look_ahead: tool({
    description: "Projected net worth at some points in time, in today's dollars, from the plan, assets and debts. Shows Future, zoomed to the longest. Give months for anything under two years, years for the rest.",
    inputSchema: z.object({
      months: list(z.number().int().min(1).max(600), 8).optional(),
      years: list(z.number().min(1).max(50), 8).optional(),
    }),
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
  /** Who was asked. */
  model?: string;
  effort?: string;
  /** Attached to it. For the person: the model hears about files in `screen`. */
  files?: { name: string; isPicture: boolean }[];
}

export type AssistantMessage = UIMessage<MessageDetails, never, {
  [Name in ToolName]: { input: InferUITools<AssistantTools>[Name]["input"]; output: ToolResult };
}>;
