import { useSyncExternalStore } from "react";
import { isRecord } from "@/lib/budget-normalize";

/** How the assistant is set up on this device: how much it may do by itself, and where it floats. */
export interface AssistantSettings {
  /** Asks before every change. Deleting always asks. */
  isManual: boolean;
  /** Unset means whatever the site uses. */
  model?: string;
  /** How hard it thinks. Unset means whatever suits the model. */
  effort?: string;
  /** From the window's right and top edge to the O. */
  right: number;
  top: number;
  width: number;
  height: number;
  /** On a phone: from the right edge, and up from just above the navigation. */
  phoneRight: number;
  phoneUp: number;
}

const STORAGE_KEY = "oversight-assistant";
export const DEFAULT_SETTINGS: AssistantSettings = { isManual: false, right: 20, top: 124, width: 380, height: 560, phoneRight: 12, phoneUp: 0 };

let settings: AssistantSettings | null = null;
const listeners = new Set<() => void>();

export function normalizeSettings(value: unknown): AssistantSettings {
  if (!isRecord(value)) return DEFAULT_SETTINGS;
  const size = (key: "right" | "top" | "width" | "height" | "phoneRight" | "phoneUp") => {
    const raw = value[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : DEFAULT_SETTINGS[key];
  };
  return {
    isManual: value.isManual === true,
    ...(typeof value.model === "string" && { model: value.model }),
    ...(typeof value.effort === "string" && { effort: value.effort }),
    right: size("right"), top: size("top"), width: size("width"), height: size("height"),
    phoneRight: size("phoneRight"), phoneUp: size("phoneUp"),
  };
}

export function readSettings(): AssistantSettings {
  if (settings) return settings;
  try {
    settings = normalizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    settings = DEFAULT_SETTINGS;
  }
  return settings;
}

export function changeSettings(next: Partial<AssistantSettings>): void {
  settings = { ...readSettings(), ...next };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage is blocked, so it lasts until the page closes.
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};

export function useAssistantSettings(): AssistantSettings {
  return useSyncExternalStore(subscribe, readSettings, () => DEFAULT_SETTINGS);
}
