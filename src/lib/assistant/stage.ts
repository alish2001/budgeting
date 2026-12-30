import { useSyncExternalStore } from "react";
import type { ScenarioTemplate } from "@/lib/lab";
import type { Scenario } from "@/types/budget";

/**
 * What the assistant is doing on the page right now. The pages read their part of it, so
 * they stay the ones that know how to show things.
 */
export interface LabRequest {
  id: number;
  template: ScenarioTemplate;
  /** Where it should end up. */
  scenario: Scenario;
  /** Save it at the end, instead of leaving that to the person. */
  keep: boolean;
  onShown: () => void;
}

export interface ExploreRequest {
  id: number;
  kind: string[];
  look?: "bubbles" | "flow" | "categories";
  onShown: () => void;
}

interface Stage {
  /** A selector for what's being changed. The outline goes there and the eye follows. */
  target: string | null;
  lab: LabRequest | null;
  explore: ExploreRequest | null;
  /** How much of the window's bottom the chat covers. */
  covered: number;
}

const EMPTY: Stage = { target: null, lab: null, explore: null, covered: 0 };
let stage = EMPTY;
let count = 0;
const listeners = new Set<() => void>();

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};

function change(next: Partial<Stage>): void {
  stage = { ...stage, ...next };
  listeners.forEach((listener) => listener());
}

export const readStage = (): Stage => stage;
export const subscribeToStage = subscribe;

export function useStage<Key extends keyof Stage>(key: Key): Stage[Key] {
  return useSyncExternalStore(subscribe, () => stage[key], () => EMPTY[key]);
}

export const pointAt = (target: string | null): void => change({ target });
export const setCovered = (covered: number): void => {
  if (covered !== stage.covered) change({ covered });
};

/** Waits for the page to say it's done, but not forever: the conversation has to go on. */
function perform(most: number, start: (onShown: () => void) => void): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, most);
    start(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/** Resolves once the result is on screen, or the person has taken over or closed it. */
export const playInLab = (request: Omit<LabRequest, "id" | "onShown">): Promise<void> =>
  perform(15_000, (onShown) => change({ lab: { ...request, id: ++count, onShown } }));
export const endLab = (): void => change({ lab: null });

export async function showInExplore(request: Omit<ExploreRequest, "id" | "onShown">): Promise<void> {
  await perform(8_000, (onShown) => change({ explore: { ...request, id: ++count, onShown } }));
  change({ explore: null });
}
