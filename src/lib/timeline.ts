/** The stretch of months on screen. */
export interface TimeWindow {
  from: number;
  span: number;
}

/** As close as it gets: a season fills the page. */
export const CLOSEST = 3;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Keeps a window between today and `horizon`. */
export function fitWindow({ from, span }: TimeWindow, horizon: number): TimeWindow {
  const fitted = clamp(span, CLOSEST, horizon);
  return { from: clamp(from, 0, horizon - fitted), span: fitted };
}

/** Changes how much time shows, while `month` stays `at` the same place (0 is the left edge, 1 the right). */
export function zoomAround(month: number, at: number, span: number, horizon: number): TimeWindow {
  const fitted = clamp(span, CLOSEST, horizon);
  return fitWindow({ from: month - at * fitted, span: fitted }, horizon);
}

/** Slides a window just far enough to show `month`. */
export function reveal(window: TimeWindow, month: number): TimeWindow {
  return { ...window, from: clamp(window.from, month - window.span, month) };
}

/** The whole month nearest to `month` that a window shows. */
export function nearestShown({ from, span }: TimeWindow, month: number): number {
  return clamp(month, Math.ceil(from - 1e-6), Math.floor(from + span + 1e-6));
}

/** Months between marks along the bottom, for at most `most` steps across. */
export function getTickStep(span: number, most: number): number {
  return [1, 2, 3, 6, 12, 24, 60].find((step) => span / step <= most) ?? 120;
}

/**
 * Lowest and highest amount to draw. Decades start from zero, so growth keeps its true size;
 * closer in, the amounts close in too, or a few months would be a flat line. `closeness` is
 * 0 for decades and 1 for close up.
 */
export function getValueRange(least: number, most: number, span: number) {
  const closeness = clamp(Math.log(360 / span) / Math.log(360 / 120), 0, 1);
  const spread = Math.max(most - least, Math.abs(most) * 0.01, 1);
  const zero = Math.min(0, least);
  const top = Math.max(most, 1);
  // A little air under the lowest point, but nothing below zero that isn't
  const floor = least < 0 ? least - spread * 0.12 : Math.max(0, least - spread * 0.12);
  return {
    closeness,
    low: zero + (floor - zero) * closeness,
    high: top + (Math.max(most, least + spread) - top) * closeness,
  };
}
