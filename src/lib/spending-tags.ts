import { isRecord } from "@/lib/budget-normalize";
import type { LensAngle, LensTags } from "@/lib/lens";

/**
 * What an AI said about purchases: once for each shop, and again only where one purchase
 * differs. It lives in the spending log, so it's saved, backed up and synced along with the
 * purchases, and a purchase that a sync brings in later is described from the start.
 */
export interface SpendingTags {
  angles: LensAngle[];
  /** By merchant key. */
  shops: Record<string, ShopTags>;
  /** By transaction id. */
  own: Record<string, OwnTags>;
}

/** Left out for an AI. What a person chose is never replaced by what an AI says. */
export type TaggedBy = "person" | "rule";

export interface ShopTags extends LensTags {
  name: string;
  by?: TaggedBy;
}

/** `path` and `unsure` come together: a different path has its own doubts. */
export interface OwnTags extends Partial<LensTags> {
  /** When the merchant key doesn't tell two shops apart. */
  shop?: string;
  by?: TaggedBy;
}

/** Sent to the database when they're removed. Leaving tags out means nothing changed. */
export const NO_TAGS: SpendingTags = { angles: [], shops: {}, own: {} };

/** The database keeps these two angles for the path and the shop. */
export const RESERVED_ANGLES: ReadonlySet<string> = new Set(["what", "shop"]);

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

function readTags(raw: unknown): Partial<LensTags> {
  if (!isRecord(raw)) return {};
  const path = Array.isArray(raw.path) ? raw.path.filter(isText) : [];
  const tags = isRecord(raw.tags) ? Object.entries(raw.tags).filter((entry): entry is [string, string] => isText(entry[1])) : [];
  return {
    ...(path.length > 0 && { path, unsure: raw.unsure === true }),
    ...(tags.length > 0 && { tags: Object.fromEntries(tags) }),
  };
}

const readBy = (raw: Record<string, unknown>): { by?: TaggedBy } =>
  raw.by === "person" || raw.by === "rule" ? { by: raw.by } : {};

export function normalizeTags(value: unknown): SpendingTags | undefined {
  if (!isRecord(value)) return undefined;
  const entries = (raw: unknown) => (isRecord(raw) ? Object.entries(raw) : []);
  return {
    angles: (Array.isArray(value.angles) ? value.angles : []).flatMap((raw) =>
      isRecord(raw) && isText(raw.id) && isText(raw.label) && !RESERVED_ANGLES.has(raw.id) ? [{ id: raw.id, label: raw.label }] : [],
    ),
    shops: Object.fromEntries(
      entries(value.shops).flatMap(([key, raw]) => {
        const { path, tags = {}, unsure = false } = readTags(raw);
        return path && isRecord(raw) && isText(raw.name) ? [[key, { name: raw.name, path, tags, unsure, ...readBy(raw) }]] : [];
      }),
    ),
    own: Object.fromEntries(
      entries(value.own).flatMap(([id, raw]) => {
        if (!isRecord(raw)) return [];
        const own: OwnTags = { ...(isText(raw.shop) && { shop: raw.shop }), ...readTags(raw) };
        return Object.keys(own).length > 0 ? [[id, { ...own, ...readBy(raw) }]] : [];
      }),
    ),
  };
}

/** Both, and `first` where they disagree. */
export function mergeTags(first?: SpendingTags, second?: SpendingTags): SpendingTags | undefined {
  if (!first || !second) return first ?? second;
  return {
    angles: [...first.angles, ...second.angles.filter(({ id }) => !first.angles.some((angle) => angle.id === id))],
    shops: { ...second.shops, ...first.shops },
    own: { ...second.own, ...first.own },
  };
}

const chosenByPerson = <Entry extends { by?: TaggedBy }>(entries: Record<string, Entry>) =>
  Object.fromEntries(Object.entries(entries).filter(([, { by }]) => by === "person"));

/** What an AI says now, on top of what it said before and under whatever a person chose. */
export function retag(before: SpendingTags | undefined, next: SpendingTags): SpendingTags {
  if (!before) return next;
  const merged = mergeTags(next, before)!;
  return {
    ...merged,
    shops: { ...merged.shops, ...chosenByPerson(before.shops) },
    own: { ...merged.own, ...chosenByPerson(before.own) },
  };
}

export const hasTags = (tags: SpendingTags | undefined): tags is SpendingTags =>
  tags !== undefined && (Object.keys(tags.shops).length > 0 || Object.keys(tags.own).length > 0);
