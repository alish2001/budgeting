import { z } from "zod";
import { purchaseQuery } from "@/lib/assistant/tools";

/**
 * Everything the assistant can have done to purchases. The browser sends one of these, made
 * from what the model asked for; both are checked again here, and nothing in them ever
 * becomes SQL. Who it's about never comes from a request, only from the sign-in.
 */

const purchase = z.string().min(1).max(200);
const words = z.string().max(300);
const change = z.uuid();
const revision = z.number().int().min(0);
const day = z.iso.date();
const loaded = z.object({
  months: z.array(z.string().regex(/^(all|20\d\d-(0[1-9]|1[0-2]))$/)).max(1_200),
  ids: z.array(purchase).max(5_000),
});

const wanted = z.object({
  groups: z.array(z.object({
    shops: z.array(words).max(300), purchases: z.array(purchase).max(200),
    target: z.string().min(1).max(200).optional(), everything: z.boolean().optional(),
    kind: z.array(z.string().min(1).max(40)).min(1).max(4).optional(), need: z.string().max(40).optional(), unsure: z.boolean(),
  })).max(80),
  links: z.array(z.array(purchase).min(2).max(4)).max(100),
  linkTransfers: z.boolean(),
  names: z.array(z.object({ shop: words, name: z.string().min(1).max(120) })).max(150),
});

export const bookRequest = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("look"), transfers: z.boolean().optional(), today: day,
    queries: z.array(purchaseQuery.omit({ in: true }).extend({
      in: z.union([z.object({ item: z.string().min(1).max(200) }), z.object({ category: z.string().min(1).max(200) })]).optional(),
    })).max(8),
  }),
  z.object({ do: z.literal("summary") }),
  z.object({ do: z.literal("prepare"), change: wanted }),
  z.object({ do: z.literal("change"), id: change, revision, change: wanted, loaded }),
  z.object({ do: z.literal("undo"), changes: z.array(change).min(1).max(200), isUndo: z.boolean(), revision, loaded }),
  z.object({ do: z.literal("rows"), ids: z.array(purchase).min(1).max(200) }),
]);

export type BookRequest = z.infer<typeof bookRequest>;
