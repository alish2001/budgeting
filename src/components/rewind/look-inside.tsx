"use client";

import { useState } from "react";
import type { PageSource, SqlAnswer } from "@/components/rewind/page-database";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const QUESTIONS: { ask: string; sql: string }[] = [
  {
    ask: "How many Halcyon shares do I own, and where?",
    sql: `select account, round(units, 2) as shares, value
from holdings where symbol = 'HLCN'
union all
select 'Altogether', round(sum(units), 2), sum(value)
from holdings where symbol = 'HLCN'`,
  },
  {
    ask: "What was I worth the day I bought the condo?",
    sql: `select t.on_date, sum(h.value) as net_worth
from transactions t
cross join lateral holdings_on(t.on_date) h
where t.label = 'Bought the condo'
group by t.on_date`,
  },
  {
    ask: "What do I owe, and what does it cost me?",
    sql: `select h.account, -h.value as owed, r.annual_rate as rate,
       round(-h.value * r.annual_rate / 100 / 12, 2) as interest_a_month
from holdings h
cross join lateral (
  select annual_rate from account_rates
  where account_id = h.account_id and starts_on <= current_date
  order by starts_on desc limit 1
) r
where h.value < 0 order by h.value`,
  },
  {
    ask: "What does eating out come to each year?",
    sql: `select extract(year from on_date) as year,
       sum(amount) as spent, count(*) as times
from spending where category = 'Wants > Eating out'
group by 1 order by 1`,
  },
  {
    ask: "What was the AI unsure about?",
    sql: `select m.name as shop, t.name as guess, mt.reason,
       (select count(*) from transactions x where x.merchant_id = m.id) as purchases
from merchant_tags mt
join merchants m on m.id = mt.merchant_id
join tags t on t.id = mt.tag_id
where mt.is_unsure and t.angle = 'what'`,
  },
  { ask: "What did I pay for the coins, and what are they worth?", sql: `select t.on_date, t.label, round(t.units, 3) as coins, t.unit_price as price_usd,
       round(t.units * p.price, 0) as worth_now_usd
from transactions t
join assets a on a.id = t.asset_id and a.kind = 'crypto'
cross join lateral (
  select price from prices where asset_id = a.id order by on_date desc limit 1
) p order by 1` },
];

const show = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return value instanceof Date ? value.toISOString().slice(0, 10) : JSON.stringify(value);
  const text = String(value);
  // A year is a number too, but not an amount.
  return /^-?\d{5,}(\.\d+)?$|^-?\d+\.\d+$/.test(text) ? Number(text).toLocaleString("en-US", { maximumFractionDigits: 3 }) : text;
};

/** The same database an AI would get: ask a question, see the query, change it. */
export function LookInside({ sql }: { sql: PageSource["sql"] }) {
  const [active, setActive] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<SqlAnswer | null>(null);
  const [problem, setProblem] = useState("");

  const run = async (query: string) => {
    setProblem("");
    try {
      setAnswer(await sql({ text: query }));
    } catch (error) {
      setAnswer(null);
      setProblem(error instanceof Error ? error.message : "That didn’t work");
    }
  };
  const columns = answer?.rows[0] ? Object.keys(answer.rows[0]) : [];

  return (
    <section aria-labelledby="look-inside" className="border-t border-border pt-10">
      <h2 id="look-inside" className="font-serif text-2xl">Ask the database</h2>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        Pick a question to see its query and answer. An AI connected to Oversight would write these itself.
      </p>
      <div className="mt-5 grid gap-8 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <ul className="-mx-3">
          {QUESTIONS.map((question, index) => (
            <li key={question.ask}>
              <button
                type="button"
                aria-pressed={active === index}
                onClick={() => {
                  setActive(index);
                  setText(question.sql);
                  void run(question.sql);
                }}
                className={cn(
                  "min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  active === index ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {question.ask}
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0">
          <form onSubmit={(event) => { event.preventDefault(); void run(text); }}>
            <Textarea
              aria-label="Query" value={text} spellCheck={false} rows={Math.max(6, text.split("\n").length)}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void run(text); }}
              placeholder="select * from holdings" className="font-mono text-sm leading-relaxed"
            />
            <div className="mt-3 flex items-center gap-4">
              <Button type="submit" disabled={!text.trim()}>Run</Button>
              {answer && (
                <p role="status" className="text-xs text-muted-foreground tabular-nums">
                  {answer.count === 1 ? "1 row" : `${answer.count.toLocaleString("en-US")} rows`} in {answer.ms < 10 ? answer.ms.toFixed(1) : Math.round(answer.ms)} ms
                </p>
              )}
            </div>
          </form>
          {problem && <p role="alert" className="mt-4 font-mono text-sm text-destructive">{problem}</p>}
          {answer && columns.length > 0 && (
            <div className="mt-5 max-h-96 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>{columns.map((column) => <th key={column} className="whitespace-nowrap border-b border-border py-2 pr-6 font-medium text-muted-foreground">{column.replaceAll("_", " ")}</th>)}</tr>
                </thead>
                <tbody>
                  {answer.rows.map((row, index) => (
                    <tr key={index}>{columns.map((column) => <td key={column} className="border-b border-border/60 py-2 pr-6 tabular-nums">{show(row[column])}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
