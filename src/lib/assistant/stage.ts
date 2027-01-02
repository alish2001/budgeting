import { useSyncExternalStore } from "react";
import type { MoneySource } from "@/backend/money-source";
import type { ScenarioTemplate } from "@/lib/lab";
import type { Scenario } from "@/types/budget";
import type { Answer } from "@/lib/assistant/look";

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

/** How far Future should look, in months. */
export interface AheadRequest {
  months: number;
  onShown: () => void;
}

/** Everything Rewind holds. */
export type RewoundPast = Awaited<ReturnType<MoneySource["rewind"]>>;

/** A day for Rewind to go to. Without one it stays where it is. */
export interface RewindRequest {
  day?: string;
  /** What it has and which step it's at, or nothing when it couldn't be read. */
  onShown: (past: RewoundPast | null, step: number) => void;
}

/** An answer worth looking at, on top of the Plan page until it's closed. */
export interface Board {
  id: string;
  answer: Answer;
  /** What it was narrowed down to, which is where Explore goes for more. */
  about?: string;
}

interface Stage {
  /** Where the O itself has gone. It stays there while the outline moves on. */
  flight: { target: string; onThere: () => void } | null;
  board: Board | null;
  /** A selector for what's being changed. The outline goes there and the eye follows. */
  target: string | null;
  lab: LabRequest | null;
  explore: ExploreRequest | null;
  ahead: AheadRequest | null;
  rewind: RewindRequest | null;
  /** How much of the window's bottom the chat covers. */
  covered: number;
}

const EMPTY: Stage = { flight: null, board: null, target: null, lab: null, explore: null, ahead: null, rewind: null, covered: 0 };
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
export const setBoard = (board: Board | null): void => change({ board });
export const flyHome = (): void => {
  if (stage.flight) change({ flight: null });
};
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

/** Sends the O over to something. Nobody waits long: when it can't get there, things go on without it. */
export async function flyTo(target: string): Promise<void> {
  if (stage.flight?.target === target) return;
  await perform(700, (onThere) => change({ target, flight: { target, onThere } }));
}

/** Resolves once the result is on screen, or the person has taken over or closed it. */
export const playInLab = (request: Omit<LabRequest, "id" | "onShown">): Promise<void> =>
  perform(15_000, (onShown) => change({ lab: { ...request, id: ++count, onShown } }));
export const endLab = (): void => change({ lab: null });

export async function showInExplore(request: Omit<ExploreRequest, "id" | "onShown">): Promise<void> {
  await perform(8_000, (onShown) => change({ explore: { ...request, id: ++count, onShown } }));
  change({ explore: null });
}

export async function showAhead(months: number): Promise<void> {
  await perform(1_500, (onShown) => change({ ahead: { months, onShown } }));
  change({ ahead: null });
}

/** Takes Rewind to a day and comes back with what it shows. Null when it couldn't be read. */
export async function rewindTo(day?: string): Promise<{ past: RewoundPast; step: number } | null> {
  let found: { past: RewoundPast; step: number } | null = null;
  // The server can be asleep, and the first look at a coin fetches its history
  await perform(20_000, (onShown) => change({ rewind: { day, onShown: (past, step) => {
    found = past && { past, step };
    onShown();
  } } }));
  change({ rewind: null });
  return found;
}

/** The day Rewind is at. Nobody draws it, so nobody has to hear while it's playing. */
let rewound: { day: string; total: number } | null = null;
export const noteRewound = (next: typeof rewound): void => {
  rewound = next;
};
export const readRewound = () => rewound;
