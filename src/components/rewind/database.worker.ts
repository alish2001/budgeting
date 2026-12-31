/**
 * Postgres, running in this tab, away from the thread that draws. It holds only
 * made-up money and forgets it all when the tab closes.
 */
import { createInPage } from "@/backend/in-page";
import { migrate } from "@/backend/migrations";
import { createMoneySource } from "@/backend/money-source";
import { addSample, SAMPLE_USER } from "@/backend/sample";
import { PastProblem } from "@/lib/past-problem";

export type WorkerReply =
  | { kind: "progress"; step: number }
  | { kind: "answer"; id: number; result?: unknown; error?: string; isProblem?: boolean };

const reply = (message: WorkerReply) => self.postMessage(message);
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

async function start() {
  const database = await createInPage();
  reply({ kind: "progress", step: 1 });
  await migrate(database);
  await addSample(database, today);
  reply({ kind: "progress", step: 2 });
  return {
    ...createMoneySource(database, SAMPLE_USER, today),
    /** Anything goes: it's a throwaway copy, and still only one person's rows. */
    sql: ({ text }: { text: string }) =>
      database.asUser(SAMPLE_USER, async (db) => {
        const began = performance.now();
        const rows = await db.query(text);
        return { rows: rows.slice(0, 200), count: rows.length, ms: performance.now() - began };
      }),
  } as Record<string, (input: never) => Promise<unknown>>;
}

const ready = start();

self.addEventListener("message", async ({ data }: MessageEvent<{ id: number; question: string; input: never }>) => {
  try {
    const questions = await ready;
    reply({ kind: "answer", id: data.id, result: await questions[data.question](data.input) });
  } catch (error) {
    reply({ kind: "answer", id: data.id, error: error instanceof Error ? error.message : String(error), isProblem: error instanceof PastProblem });
  }
});
