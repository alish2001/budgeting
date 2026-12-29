import { LENS_FORMAT } from "@/lib/lens";

/** What to ask an AI that can already see someone's transactions. */
export const LENS_PROMPT = `Describe my spending in layers so I can explore it in Oversight.

1. Get my transactions for the last 2 months. Use the Lunch Money tools if you have them (read only, change nothing). Otherwise ask me for a file.
2. Keep only real spending. Leave out income, transfers between my own accounts, credit card payments, investments, and pairs that cancel out. Keep refunds as negative amounts.
3. Describe each shop once, not each purchase. Clean up its name, then give it:
   - "path": 1 to 4 levels from broad to narrow, such as ["Food", "Eating out", "Pizza"]. Aim for 5 to 9 groups at the top. Reuse the same words, so shops of a kind end up together. Don't repeat the shop's name.
   - "tags": one short value for every angle.
   - "unsure": true if you're guessing. Never guess silently.
   If one purchase differs from the rest of its shop, put its own "path", "tags" or "unsure" on that purchase.
4. Use these angles, plus any others that suit my spending:
   need: "Need" or "Want". rhythm: "Bill", "Habit" or "One-off".
5. If you can see more context, such as order emails, receipts or my notes, use it. Ask me about the few largest purchases you can't place.
6. Check that the amounts add up to what you kept, and tell me what you left out.

Save it as oversight-spending.json in my Downloads folder, and copy its contents to my clipboard if you can. Use exactly this format:

{
  "format": "${LENS_FORMAT}",
  "version": 1,
  "angles": [
    { "id": "need", "label": "Need or want" },
    { "id": "rhythm", "label": "Habit or one-off" }
  ],
  "merchants": [
    { "name": "Corner Pizza", "path": ["Food", "Eating out", "Pizza"], "tags": { "need": "Want", "rhythm": "Habit" }, "unsure": false }
  ],
  "purchases": [
    { "date": "2026-01-31", "amount": 18.5, "merchant": "Corner Pizza", "label": "CORNER PIZZA #12", "note": "optional" }
  ]
}

Then tell me to open Oversight, press Cmd+K, choose "Explore spending", and drop the file in or paste it.`;
