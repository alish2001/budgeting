import { describe, expect, test } from "bun:test";
import {
  buildLensTree,
  cutLens,
  findLensNode,
  getLensFocus,
  parseLens,
  readLens,
  serializeLens,
  type Lens,
  type LensNode,
  formatLensSpan,
} from "@/lib/lens";
import {
  fitBubble,
  fitLabel,
  getBubbleInView,
  HOME,
  layoutBubbles,
  layoutLensFlow,
  moveView,
  wrapLabel,
  zoomView,
  type Bubble,
} from "@/lib/lens-layout";
import { LENS_PROMPT } from "@/lib/lens-prompt";
import { createSampleLens } from "@/lib/lens-sample";

const FILE = {
  format: "oversight-spending",
  version: 1,
  angles: [{ id: "need", label: "Need or want" }],
  merchants: [
    { name: "Slice", path: ["Food", "Pizza"], tags: { need: "Want", other: "x" } },
    { name: "Mart", path: ["Food", "Groceries"], tags: { need: "Need" }, unsure: true },
    { name: "Rent Co", path: ["Home"], tags: { need: "Need" } },
  ],
  purchases: [
    { date: "2026-01-02", amount: 10.1, merchant: "Slice" },
    { date: "2026-01-03", amount: 20.2, merchant: "Slice" },
    { date: "2026-01-04", amount: 50, merchant: "Mart" },
    { date: "2026-01-05", amount: -5, merchant: "Mart" },
    { date: "2026-01-06", amount: 7, merchant: "Mart", path: ["Gifts"], tags: { need: "Want" }, unsure: false },
    { date: "2026-01-01", amount: 1000, merchant: "Rent Co" },
  ],
};

const read = (file: unknown): Lens => {
  const result = parseLens(file);
  if ("error" in result) throw new Error(result.error);
  return result.lens;
};
const flatten = (node: LensNode): LensNode[] => [node, ...node.children.flatMap(flatten)];

describe("reading a file", () => {
  test("accepts the example in the instructions", () => {
    const example = LENS_PROMPT.slice(LENS_PROMPT.indexOf("\n{\n") + 1, LENS_PROMPT.lastIndexOf("\n}") + 2);
    expect("lens" in readLens(example)).toBe(true);
  });

  test("accepts a chat's code fence, and survives being saved", () => {
    const result = readLens("```json\n" + JSON.stringify(FILE) + "\n```");
    if ("error" in result) throw new Error(result.error);
    expect(readLens(serializeLens(result.lens))).toEqual(result);
  });

  test("counts what it can't read and keeps the rest", () => {
    const bad = [{ date: "yesterday", amount: 1, merchant: "Slice" }, { date: "2026-01-01", amount: "5", merchant: "Slice" }, null];
    const result = parseLens({ ...FILE, purchases: [...FILE.purchases, ...bad] });
    if ("error" in result) throw new Error(result.error);
    expect(result.skipped).toBe(3);
    expect(result.lens.purchases).toHaveLength(6);
  });

  test("keeps purchases from a shop nobody described", () => {
    const lens = read({ ...FILE, purchases: [{ date: "2026-01-01", amount: 5, merchant: "Mystery" }] });
    expect(buildLensTree(lens).children[0].label).toBe("Not sorted yet");
  });

  test("turns away other files", () => {
    for (const value of [null, [], {}, { ...FILE, format: "other" }, { ...FILE, version: 2 }, { ...FILE, purchases: [] }]) {
      expect("error" in parseLens(value)).toBe(true);
    }
    expect("error" in readLens("not json")).toBe(true);
  });
});

describe("the tree", () => {
  test("every level adds up to the same total, whatever it's grouped by", () => {
    for (const lens of [read(FILE), createSampleLens()]) {
      const total = Math.round(lens.purchases.reduce((sum, { amount }) => sum + amount, 0) * 100);
      for (const angle of [null, ...lens.angles.map(({ id }) => id)]) {
        const tree = buildLensTree(lens, angle);
        expect(Math.round(tree.total * 100)).toBe(total);
        const nodes = flatten(tree);
        for (const node of nodes) {
          if (node.children.length === 0) continue;
          const parts = node.children.reduce((sum, child) => sum + Math.round(child.total * 100), 0);
          expect(parts).toBe(Math.round(node.total * 100));
        }
        expect(new Set(nodes.map(({ id }) => id)).size).toBe(nodes.length);
      }
    }
  });

  test("sorts by size and lets one purchase differ from its shop", () => {
    const tree = buildLensTree(read(FILE));
    expect(tree.children.map(({ label }) => label)).toEqual(["Home", "Food", "Gifts"]);
    expect(tree.children[2]).toMatchObject({ total: 7, isGuess: false });
    expect(tree.children[1].children.map(({ label, isGuess }) => [label, isGuess])).toEqual([
      ["Groceries", true],
      ["Pizza", false],
    ]);
  });

  test("a shop keeps its id when regrouped", () => {
    const lens = read(FILE);
    const id = flatten(buildLensTree(lens)).find(({ label }) => label === "Rent Co")!.id;
    expect(findLensNode(buildLensTree(lens, "need"), id)?.label).toBe("Rent Co");
  });

  test("going in skips groups that hold a single group", () => {
    const pizza = buildLensTree(read(FILE)).children[1].children[1];
    expect(getLensFocus(pizza).label).toBe("Slice");
  });
});

describe("layouts", () => {
  test("bubbles stay inside what they're part of, with areas that match what was spent", () => {
    const check = (bubble: Bubble) => {
      bubble.parts.forEach((part, index) => {
        expect(Math.hypot(part.x - bubble.x, part.y - bubble.y) + part.r).toBeLessThan(bubble.r);
        const [first] = bubble.parts;
        expect(part.r ** 2 / part.node.total / (first.r ** 2 / first.node.total)).toBeCloseTo(1, 5);
        for (const other of bubble.parts.slice(index + 1)) {
          expect(Math.hypot(part.x - other.x, part.y - other.y)).toBeGreaterThan((part.r + other.r) * 0.999);
        }
        check(part);
      });
    };
    check(layoutBubbles(buildLensTree(createSampleLens())));
  });

  test("zooming keeps the point under the pointer, and all the way out is home", () => {
    const at = { x: 0.3, y: -0.2 };
    const near = zoomView(HOME, 4, at, 0.01);
    expect((at.x - near.x) / near.width).toBeCloseTo(at.x / HOME.width, 5);
    expect(zoomView(near, 100, at, 0.2).width).toBe(0.2);
    expect(zoomView(near, 0.001, at, 0.01)).toEqual(HOME);
  });

  test("filling the view with a bubble puts it in focus, and half way there is in between", () => {
    const root = layoutBubbles(buildLensTree(createSampleLens()));
    const food = root.parts.find(({ node }) => node.label === "Food")!;
    expect(getBubbleInView(root, HOME)).toBe(root);
    expect(getBubbleInView(root, fitBubble(food))).toBe(food);
    const half = moveView(HOME, fitBubble(food), 0.5);
    expect(half.width).toBeLessThan(HOME.width);
    expect(half.width).toBeGreaterThan(fitBubble(food).width);
    expect(moveView(HOME, fitBubble(food), 1)).toEqual(fitBubble(food));
  });

  test("dates show the year only when a file spans two", () => {
    expect(formatLensSpan("2026-10-29", "2026-12-28")).toBe("Oct 29 to Dec 28");
    expect(formatLensSpan("2025-12-29", "2026-12-28")).toBe("Dec 29, 2025 to Dec 28, 2026");
  });

  test("a stream leaves its parent in order, and small parts fold together", () => {
    const shape = cutLens(buildLensTree(createSampleLens()), 9);
    const options = { width: 800, moneyHeight: 400, labelColumn: 150, slot: 20, maxParts: 3, unfolded: new Set<string>() };
    const { parts, height } = layoutLensFlow(shape, options);
    expect(parts.some(({ folded }) => folded > 1)).toBe(true);
    expect(parts.every(({ shape: [x, y, tall] }) => x >= 0 && x <= 650 && y >= -200 && y + tall <= height + 200)).toBe(true);
    const all = layoutLensFlow(shape, { ...options, maxParts: 999 });
    expect(all.parts.every(({ folded }) => folded === 0)).toBe(true);
    const root = all.parts.find(({ level }) => level === 0)!;
    const branches = all.parts.filter(({ level }) => level === 1);
    expect(branches[0].shape[4]).toBeCloseTo(root.shape[1], 5);
    expect(branches.reduce((sum, part) => sum + part.height, 0)).toBeCloseTo(root.height, 0);
  });

  test("labels break between words and end in …", () => {
    expect(wrapLabel("Late night pizza", 10, 2)).toEqual(["Late night", "pizza"]);
    expect(wrapLabel("Subscriptions", 8, 1)).toEqual(["Subscri…"]);
    expect(wrapLabel("Food", 2, 1)).toEqual([]);
    expect(fitLabel("Sweets and drinks").lines.join(" ")).toBe("Sweets and drinks");
    expect(fitLabel("Food").fontSize).toBeGreaterThan(fitLabel("Subscriptions").fontSize);
  });
});
