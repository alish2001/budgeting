import { hierarchy, packEnclose, packSiblings, treemap } from "d3-hierarchy";
import { getCash, type WrappedStory } from "@/lib/wrapped/story";

/**
 * Where every purchase goes in each scene. The same squares are used throughout, one
 * for each purchase, so a scene is only ever a new arrangement of the same year.
 */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One purchase as it's drawn. x and y are its middle. */
export interface Mark {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise, in radians. */
  turn: number;
  /** From 0, a square, to 1, a circle. */
  round: number;
  alpha: number;
  /** From 0, the ink, to 1, the colour of its kind. */
  tint: number;
}

export interface Label {
  id: number;
  x: number;
  y: number;
  text: string;
}

/** Something under the pointer, by its position in the story's list. */
export type Probe = (x: number, y: number) => number | null;

export interface Layout {
  marks: Mark[];
  labels?: Label[];
  /** The paper bands round bundles of cash, drawn over the squares. */
  bands?: Area[];
  /** Milliseconds before each square sets off. Scattered when left out. */
  delays?: number[];
  probe?: Probe;
}

export interface Stage {
  /** Where the scene has room to draw. */
  area: Area;
  screen: { width: number; height: number };
  /** Seconds. Only the opening keeps moving. */
  time: number;
}

type Arrange = (story: WrappedStory, stage: Stage) => Layout;

const TURN = Math.PI * 2;
const HIDDEN: Mark = { x: 0, y: 0, width: 0, height: 0, turn: 0, round: 0, alpha: 0, tint: 1 };
const mark = (given: Partial<Mark>): Mark => ({ ...HIDDEN, alpha: 1, ...given });

/** From 0 to 1, always the same for the same pair. */
export function hash(a: number, b: number): number {
  let value = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

const middleOf = ({ x, y, width, height }: Area) => ({ x: x + width / 2, y: y + height / 2 });

/** The logo's O, thick at the sides and thin at the top, with the year flowing round it. */
export const arrangeOpening: Arrange = ({ purchases }, { area, time }) => {
  const middle = middleOf(area);
  const tall = Math.min(area.height * 0.47, area.width * 0.53);
  const size = Math.max(2.5, Math.min(11, (tall * 5.6) / Math.sqrt(purchases.length) / 5.4));
  return {
    marks: purchases.map((_, index) => {
      const speed = 0.012 + hash(index, 3) * 0.02;
      const angle = ((index / purchases.length + time * speed) % 1) * TURN;
      const thick = 0.05 + 0.3 * Math.sin(angle) ** 2;
      const away = 1 - thick * hash(index, 5);
      const own = size * (0.55 + hash(index, 7) * 0.75);
      return mark({
        x: middle.x + Math.sin(angle) * tall * 0.9 * away,
        y: middle.y - Math.cos(angle) * tall * (1 - thick * 0.55 * hash(index, 5)),
        width: own,
        height: own,
      });
    }),
  };
};

/** The total as bundles of cash, stacked like bricks. Each line in a bundle is a purchase. */
export const arrangeCash: Arrange = ({ purchases, total }, { area }) => {
  const { bundles } = getCash(total);
  const ratio = 3.6;
  // As few rows as fill the space, widest at the bottom
  let best = { base: 1, height: 0 };
  for (let base = 1; base <= bundles; base += 1) {
    let rows = 0;
    for (let left = bundles; left > 0; rows += 1) left -= Math.max(1, base - (rows % 2));
    const height = Math.min(area.height / rows, area.width / base / ratio, 64);
    if (height > best.height) best = { base, height };
  }
  const { base, height } = best;
  const width = height * ratio;
  const middle = area.x + area.width / 2;
  const floor = area.y + area.height;
  const boxes: Area[] = [];
  for (let row = 0; boxes.length < bundles; row += 1) {
    const across = Math.min(bundles - boxes.length, Math.max(1, base - (row % 2)));
    for (let column = 0; column < across; column += 1) {
      boxes.push({
        x: middle + (column - across / 2) * width + width * 0.015,
        y: floor - (row + 1) * height + height * 0.06,
        width: width * 0.97,
        height: height * 0.88,
      });
    }
  }
  const lines = purchases.length / bundles;
  return {
    marks: purchases.map((_, index) => {
      const bundle = Math.min(bundles - 1, Math.floor(index / lines));
      const box = boxes[bundle];
      const step = box.height / lines;
      const line = index - bundle * lines;
      return mark({
        // Never quite squared up, like real paper
        x: box.x + box.width / 2 + (hash(index, 11) - 0.5) * width * 0.02,
        y: box.y + box.height - (line + 0.5) * step,
        width: box.width * (0.985 + hash(index, 13) * 0.015),
        height: Math.max(0.6, step * 0.72),
        tint: 0,
        alpha: 0.5 + hash(index, 17) * 0.5,
      });
    }),
    bands: boxes.map((box) => ({ x: box.x + box.width * 0.44, y: box.y - 1, width: box.width * 0.12, height: box.height + 2 })),
  };
};

/** A column for each month, as tall as what it came to, in layers a purchase thick. */
export const arrangeMonths = (story: WrappedStory, { area }: Stage, chosen: number, name: (key: string) => string): Layout => {
  const { purchases, months } = story;
  const room = 28;
  const wide = area.width / months.length;
  const most = Math.max(...months.map(({ total }) => total));
  const scale = (area.height - room) / most;
  const floor = area.y + area.height - room;
  const marks: Mark[] = purchases.map(() => HIDDEN);
  months.forEach((_, month) => {
    let top = floor;
    purchases
      .map((purchase, index) => ({ ...purchase, index }))
      .filter((purchase) => purchase.month === month)
      .sort((a, b) => a.kind - b.kind || b.amount - a.amount)
      .forEach(({ amount, index }) => {
        const height = amount * scale;
        marks[index] = mark({
          x: area.x + (month + 0.5) * wide,
          y: top - height / 2,
          width: Math.min(120, wide * 0.8),
          // A sliver between purchases, where there's room for one
          height: Math.max(0.5, height - Math.min(1, height * 0.25)),
          alpha: month === chosen ? 1 : 0.28,
        });
        top -= height;
      });
  });
  return {
    marks,
    delays: purchases.map(({ month }) => month * 45),
    labels: months.map(({ key }, id) => ({ id, x: area.x + (id + 0.5) * wide, y: floor + 6, text: name(key) })),
    probe: (x, y) =>
      y < area.y - 24 || y > area.y + area.height + 24 || x < area.x || x > area.x + area.width
        ? null
        : Math.min(months.length - 1, Math.floor((x - area.x) / wide)),
  };
};

/** Everything to scale: a purchase twice the price takes twice the room. */
export const arrangeKinds = ({ purchases, kinds }: WrappedStory, { area }: Stage, chosen: number | null): Layout => {
  type Node = { kind: number; index?: number; amount?: number; children?: Node[] };
  const data: Node = {
    kind: -1,
    children: kinds.map((_, kind) => ({
      kind,
      children: purchases.flatMap((purchase, index) => (purchase.kind === kind ? [{ kind, index, amount: purchase.amount }] : [])),
    })),
  };
  const root = treemap<Node>().size([area.width, area.height]).paddingInner((node) => (node.depth === 0 ? 5 : 0))(
    hierarchy(data).sum(({ amount }) => amount ?? 0).sort((a, b) => b.value! - a.value!),
  );
  const marks: Mark[] = purchases.map(() => HIDDEN);
  for (const { data: { index, kind }, x0, x1, y0, y1 } of root.leaves()) {
    if (index === undefined) continue;
    const gap = Math.min(1.5, (x1 - x0) * 0.2, (y1 - y0) * 0.2);
    marks[index] = mark({
      x: area.x + (x0 + x1) / 2,
      y: area.y + (y0 + y1) / 2,
      width: Math.max(0.5, x1 - x0 - gap),
      height: Math.max(0.5, y1 - y0 - gap),
      alpha: chosen === null || chosen === kind ? 1 : 0.16,
    });
  }
  const groups = root.children ?? [];
  return {
    marks,
    probe: (x, y) =>
      groups.find((node) => x >= area.x + node.x0 && x <= area.x + node.x1 && y >= area.y + node.y0 && y <= area.y + node.y1)?.data.kind ?? null,
  };
};

/** Three columns racing to the answer, or a loose crowd until there's been a guess. */
export const arrangeGuess = ({ purchases, places, guesses }: WrappedStory, { area }: Stage, isTold: boolean): Layout => {
  const most = Math.max(...guesses.map((place) => places[place].visits));
  const wide = area.width / guesses.length;
  const room = 56;
  // As many across as keeps the squares largest
  let across = 1;
  let cell = 0;
  for (let count = 1; count <= 24; count += 1) {
    const size = Math.min((wide * 0.78) / count, (area.height - room) / Math.ceil(most / count));
    if (size > cell) [across, cell] = [count, size];
  }
  cell = Math.min(cell, 26);
  const floor = area.y + area.height - room;
  const seen = new Map<number, number>();
  const middle = middleOf(area);
  const delays: number[] = [];
  return {
    delays: isTold ? delays : undefined,
    marks: purchases.map(({ place }, index) => {
      delays[index] = 0;
      const column = guesses.indexOf(place);
      if (column < 0) return { ...HIDDEN, x: middle.x + (hash(index, 1) - 0.5) * area.width, y: floor + 40 };
      if (!isTold) {
        return mark({
          x: area.x + hash(index, 21) * area.width,
          y: area.y + hash(index, 22) * area.height,
          width: cell * 0.6,
          height: cell * 0.6,
          tint: 0,
          alpha: 0.22,
        });
      }
      const order = seen.get(place) ?? 0;
      seen.set(place, order + 1);
      delays[index] = (order / most) * 2200;
      return mark({
        x: area.x + (column + 0.5) * wide + ((order % across) - (across - 1) / 2) * cell,
        y: floor - (Math.floor(order / across) + 0.5) * cell,
        width: cell - Math.min(2, cell * 0.2),
        height: cell - Math.min(2, cell * 0.2),
        alpha: place === 0 ? 1 : 0.4,
      });
    }),
    labels: isTold ? guesses.map((place, column) => ({ id: place, x: area.x + (column + 0.5) * wide, y: floor + 8, text: places[place].name })) : [],
  };
};

/** Every day as a square, with the days you went filled in. */
export const arrangeFavourite = (story: WrappedStory, { area }: Stage, name: (key: string) => string): Layout => {
  const { purchases, favourite, days, months, from } = story;
  const offset = new Date(`${from}T00:00:00Z`).getUTCDay();
  const weeks = Math.ceil((days + offset) / 7);
  // Folded into as many strips as makes the days largest
  let strips = 1;
  let cell = 0;
  const room = 22;
  for (let count = 1; count <= 4; count += 1) {
    const size = Math.min(area.width / Math.ceil(weeks / count), (area.height / count - room) / 7.6);
    if (size > cell) [strips, cell] = [count, size];
  }
  cell = Math.min(cell, 30);
  const across = Math.ceil(weeks / strips);
  const left = area.x + (area.width - across * cell) / 2;
  const deep = cell * 7.6 + room;
  const top = area.y + Math.max(0, (area.height - deep * strips) / 2) + room;
  const at = (day: number) => {
    const week = Math.floor((day + offset) / 7);
    return {
      x: left + ((week % across) + 0.5) * cell,
      y: top + Math.floor(week / across) * deep + (((day + offset) % 7) + 0.5) * cell,
    };
  };
  const taken = new Set<number>();
  const filled = new Set(purchases.filter(({ place }) => place === favourite?.place).map(({ day }) => day));
  const size = cell - Math.min(3, cell * 0.2);
  const labels = months.map(({ key }, id) => {
    const first = Math.max(0, Math.round((Date.parse(`${key}-01T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
    // Over its first whole week, which is never past the end of a strip
    const place = at(first + ((7 - ((first + offset) % 7)) % 7));
    return { id, x: place.x - cell / 2, y: place.y - cell / 2 - room + 2, text: name(key) };
  });
  return {
    marks: purchases.map(({ day, place }) => {
      const isVisit = place === favourite?.place;
      // One square a day, and it's the favourite's if you went
      const isShown = !taken.has(day) && (isVisit || !filled.has(day));
      if (isShown) taken.add(day);
      return mark({ ...at(day), width: size, height: size, tint: isVisit ? 1 : 0, alpha: !isShown ? 0 : isVisit ? 1 : 0.13 });
    }),
    labels,
    delays: purchases.map(({ day }) => (day / days) * 900),
  };
};

/** A bubble for each place, larger the more you went. */
export const arrangePlaces = ({ purchases, places, placeCount }: WrappedStory, { area }: Stage, chosen: number | null): Layout => {
  const circles = packSiblings(places.slice(0, placeCount).map(({ visits }) => ({ r: Math.sqrt(visits) + 0.28, x: 0, y: 0 })));
  const whole = packEnclose(circles);
  const scale = Math.min(area.width, area.height) / 2 / whole.r;
  const middle = middleOf(area);
  const seen = new Set<number>();
  const spots = circles.map(({ x, y, r }) => ({
    x: middle.x + (x - whole.x) * scale,
    y: middle.y + (y - whole.y) * scale,
    r: (r - 0.28) * scale,
  }));
  return {
    marks: purchases.map(({ place }) => {
      const spot = spots[place];
      if (!spot) return { ...HIDDEN, ...middle };
      const isFirst = !seen.has(place);
      seen.add(place);
      // The rest wait underneath, small, so a crowd of them comes out and not a crowd of bubbles
      const side = isFirst ? spot.r * 2 : Math.min(8, spot.r);
      return mark({
        x: spot.x,
        y: spot.y,
        width: side,
        height: side,
        round: 1,
        alpha: !isFirst ? 0 : chosen === null || chosen === place ? 1 : 0.22,
      });
    }),
    probe: (x, y) => {
      const reach = Math.max(10, scale * 0.28);
      let nearest: number | null = null;
      let least = reach;
      spots.forEach((spot, place) => {
        const away = Math.hypot(spot.x - x, spot.y - y) - spot.r;
        if (away < least) [nearest, least] = [place, away];
      });
      return nearest;
    },
  };
};

/** One square grows until it's all there is. In its corner, the usual purchase at the same scale. */
export function getUsualSide({ purchases, big, typical }: WrappedStory, screen: Stage["screen"]): number {
  if (big === null) return 0;
  return Math.sqrt((screen.width * screen.height * typical) / purchases[big].amount);
}

export const arrangeBig: Arrange = ({ purchases, big }, { screen, area }) => {
  const middle = { x: screen.width / 2, y: screen.height / 2 };
  const from = middleOf(area);
  return {
    marks: purchases.map((_, index) => {
      if (index === big) return mark({ ...middle, width: screen.width + 4, height: screen.height + 4 });
      const angle = hash(index, 31) * TURN;
      const away = Math.max(screen.width, screen.height) * (0.75 + hash(index, 32) * 0.3);
      return mark({ x: from.x + Math.cos(angle) * away, y: from.y + Math.sin(angle) * away, width: 6, height: 6 });
    }),
  };
};

/**
 * The year as a ring, a ray for each day. A day's length grows much more slowly
 * than what it came to, or rent would be the only thing anyone could see.
 */
export const arrangeYou: Arrange = ({ purchases, days, isCalendarYear }, { area }) => {
  const middle = middleOf(area);
  const outer = Math.min(area.width, area.height) / 2;
  const inner = outer * 0.48;
  const reach = (amount: number) => amount ** 0.3;
  const around = isCalendarYear ? 365 : days;
  const totals = new Map<number, number>();
  for (const { day, amount } of purchases) totals.set(day, (totals.get(day) ?? 0) + amount);
  const longest = reach(Math.max(...totals.values()));
  const filled = new Map<number, number>();
  const thick = Math.max(1, ((inner * TURN) / around) * 0.82);
  return {
    marks: purchases.map(({ day, amount }) => {
      const whole = totals.get(day)!;
      const long = (reach(whole) / longest) * (outer - inner);
      const from = filled.get(day) ?? 0;
      const own = (amount / whole) * long;
      filled.set(day, from + own);
      const angle = (day / around) * TURN;
      const away = inner + from + own / 2;
      return mark({
        x: middle.x + Math.sin(angle) * away,
        y: middle.y - Math.cos(angle) * away,
        width: thick,
        height: Math.max(0.6, own - Math.min(0.8, own * 0.2)),
        turn: angle,
      });
    }),
    delays: purchases.map(({ day }) => (day / around) * 1100),
  };
};
