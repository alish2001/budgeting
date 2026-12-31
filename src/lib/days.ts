import { localToday } from "@/lib/bank-csv";

/** Formats a YYYY-MM-DD day, or the first day of a YYYY-MM month. */
export function formatIsoDate(date: string, options: Intl.DateTimeFormatOptions): string {
  const [year, month, day = 1] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", options).format(new Date(year, month - 1, day));
}

/** "Dec 22", with the year when it isn't this one. */
export function formatDay(date: string): string {
  const isThisYear = date.startsWith(localToday().slice(0, 4));
  return formatIsoDate(date, { month: "short", day: "numeric", ...(!isThisYear && { year: "numeric" }) });
}

export function addDays(date: string, by: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return localToday(new Date(year, month - 1, day + by));
}

/** "Today", "Yesterday", or "Tuesday, Dec 22". */
export function nameDay(date: string, today = localToday()): string {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  return `${formatIsoDate(date, { weekday: "long" })}, ${formatDay(date)}`;
}
