"use client";

import { useEffect, useState } from "react";
import type { PersonWithAccess } from "@/backend/assistant/access";
import type { AssistantAccess } from "@/components/assistant/assistant-gate";
import { callApi } from "@/lib/api";
import { formatMoney } from "@/lib/utils";

/** Who has the assistant, for whoever may decide that. Nobody else sees any of it. */
export function PeopleSection() {
  const [people, setPeople] = useState<PersonWithAccess[] | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let isCurrent = true;
    const load = async () => {
      const mine = await callApi("/api/assistant");
      if (!mine.ok || !((await mine.json()) as AssistantAccess).canManage) return;
      const response = await callApi("/api/assistant/people");
      if (response.ok && isCurrent) setPeople((await response.json()) as PersonWithAccess[]);
    };
    void load().catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, []);
  if (!people) return null;

  const turn = async ({ id, name, email }: PersonWithAccess, isOn: boolean) => {
    const put = (value: boolean) => setPeople((before) => before && before.map((person) => (person.id === id ? { ...person, isOn: value } : person)));
    put(isOn);
    setProblem("");
    const response = await callApi("/api/assistant/people", { method: "PUT", body: { id, isOn } }).catch(() => null);
    if (response?.ok) return;
    put(!isOn);
    setProblem(`That didn’t reach the server, so nothing changed for ${name || email}. Try again.`);
  };

  return (
    <section aria-label="Assistant" className="py-5">
      <h3 className="font-medium">Assistant</h3>
      <p className="text-sm text-muted-foreground">Who has it, and what it came to this month. Reload to see it come or go.</p>
      <ul className="mt-3">
        {people.map((person) => (
          <li key={person.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-4 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{person.name || person.email}</span>
                {person.name && <span className="block truncate text-xs text-muted-foreground">{person.email}</span>}
              </span>
              {person.spent > 0 && <span className="text-sm tabular-nums text-muted-foreground">{formatMoney(person.spent)}</span>}
              <input
                type="checkbox"
                role="switch"
                checked={person.isOn}
                onChange={(event) => void turn(person, event.target.checked)}
                className="relative h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-full bg-input outline-none transition-colors before:absolute before:left-0.5 before:top-0.5 before:size-5 before:rounded-full before:bg-background before:shadow-sm before:transition-transform checked:bg-foreground checked:before:translate-x-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:before:transition-none"
              />
            </label>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="mt-2 text-sm text-negative">{problem}</p>}
    </section>
  );
}
