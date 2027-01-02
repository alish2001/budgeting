import type { MoneySource } from "@/backend/money-source";
import type { WorkerReply } from "@/components/rewind/database.worker";
import { PastProblem } from "@/lib/past-problem";

export interface SqlAnswer {
  rows: Record<string, unknown>[];
  count: number;
  ms: number;
}

export type PageSource = MoneySource & { sql: (input: { text: string }) => Promise<SqlAnswer> };

/** Starts Postgres in a worker and answers questions from it. */
export function openPageDatabase(onProgress: (step: number) => void): { source: PageSource; close: () => void } {
  const worker = new Worker(new URL("./database.worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let count = 0;
  worker.addEventListener("message", ({ data }: MessageEvent<WorkerReply>) => {
    if (data.kind === "progress") return onProgress(data.step);
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error !== undefined) asked?.reject(data.isProblem ? new PastProblem(data.error) : new Error(data.error));
    else asked?.resolve(data.result as never);
  });
  worker.addEventListener("error", () => {
    for (const { reject } of waiting.values()) reject(new Error("The database couldn’t start in this browser"));
    waiting.clear();
  });
  const ask = (question: string) => (input: unknown = {}) =>
    new Promise<never>((resolve, reject) => {
      count += 1;
      waiting.set(count, { resolve, reject });
      worker.postMessage({ id: count, question, input });
    });
  return {
    source: {
      history: ask("history"), holdings: ask("holdings"), moments: ask("moments"), priceGaps: ask("priceGaps"), facts: ask("facts"),
      spending: ask("spending"), rewind: ask("rewind"), pastList: ask("pastList"), past: ask("past"), savePast: ask("savePast"), removePast: ask("removePast"), joinPast: ask("joinPast"), plan: ask("plan"), sql: ask("sql"),
    },
    close: () => worker.terminate(),
  };
}
