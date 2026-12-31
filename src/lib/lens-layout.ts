import { packEnclose, packSiblings } from "d3-hierarchy";
import type { LensNode, LensShape } from "@/lib/lens";
import type { MorphItem } from "@/lib/use-morph";

const ancestorsOf = (node: LensNode): string[] =>
  node.parent ? [node.parent.id, ...ancestorsOf(node.parent)] : [];

// ---------------------------------------------------------------------------
// Bubbles
// ---------------------------------------------------------------------------

/** Where a bubble is, with everything as a circle of radius 1 around 0,0. */
export interface Bubble {
  node: LensNode;
  x: number;
  y: number;
  r: number;
  /** What it splits into, drawn once it's close enough. */
  parts: Bubble[];
}

/** Room left between a bubble's edge and its parts. */
const FILL = 0.9;
/** A single part would otherwise cover what it's in. */
const FILL_ALONE = 0.76;

/**
 * Bubbles inside bubbles, all the way down to single purchases. Next to each
 * other, areas are in proportion to what was spent. Refunds have no size.
 */
export function layoutBubbles(node: LensNode, x = 0, y = 0, r = 1): Bubble {
  const circles = node.children
    .filter(({ total }) => total > 0)
    .map((child) => ({ child, x: 0, y: 0, r: Math.sqrt(child.total) }));
  if (circles.length === 0) return { node, x, y, r, parts: [] };
  const gap = circles[0].r * 0.03;
  packSiblings(circles.map((circle) => Object.assign(circle, { r: circle.r + gap })));
  const around = packEnclose(circles);
  const scale = (r * (circles.length === 1 ? FILL_ALONE : FILL)) / around.r;
  return {
    node,
    x,
    y,
    r,
    parts: circles.map((circle) =>
      layoutBubbles(
        circle.child,
        x + (circle.x - around.x) * scale,
        y + (circle.y - around.y) * scale,
        (circle.r - gap) * scale,
      ),
    ),
  };
}

/** What the camera is looking at: its centre, and how much of the world fits across. */
export interface View {
  x: number;
  y: number;
  width: number;
}

export const HOME: View = { x: 0, y: 0, width: 2.06 };

export const fitBubble = ({ x, y, r }: Bubble): View =>
  r === 1 ? HOME : { x, y, width: (r * 2) / 0.92 };

/** Part of the way from one view to another, without swinging past anything in between. */
export function moveView(from: View, to: View, share: number): View {
  if (share >= 1) return to;
  const width = from.width * (to.width / from.width) ** share;
  const change = to.width - from.width;
  const moved = Math.abs(change) < from.width * 0.001 ? share : (width - from.width) / change;
  return { x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved, width };
}

/** Zoom while the point under the pointer stays put, never leaving the bubbles behind. */
export function zoomView(view: View, factor: number, at: { x: number; y: number }, narrowest: number): View {
  const width = Math.min(HOME.width, Math.max(narrowest, view.width / factor));
  const ratio = width / view.width;
  return keepInside({ x: at.x + (view.x - at.x) * ratio, y: at.y + (view.y - at.y) * ratio, width });
}

/** The further out, the closer to the middle; all the way out is always the same. */
export function keepInside(view: View): View {
  const reach = 1 - view.width / HOME.width;
  const distance = Math.hypot(view.x, view.y);
  if (distance <= reach) return view;
  if (reach <= 0) return { ...view, x: 0, y: 0 };
  const share = reach / distance;
  return { ...view, x: view.x * share, y: view.y * share };
}

export function findBubble(bubble: Bubble, id: string): Bubble | null {
  if (bubble.node.id === id) return bubble;
  for (const part of bubble.parts) {
    const found = findBubble(part, id);
    if (found) return found;
  }
  return null;
}

/** The innermost group around the middle of the view that fills most of it. */
export function getBubbleInView(root: Bubble, view: View): Bubble {
  const next = root.parts.find(
    (part) =>
      part.parts.length > 0 &&
      part.r > view.width * 0.38 &&
      Math.hypot(part.x - view.x, part.y - view.y) < part.r,
  );
  return next ? getBubbleInView(next, view) : root;
}

/** Lay a label out in a circle of radius 100, as large as it fits. */
export function fitLabel(label: string): { lines: string[]; fontSize: number } {
  let best = { lines: [label], fontSize: 0 };
  for (const maxLines of [1, 2, 3]) {
    for (let limit = 4; limit <= label.length + 1; limit += 1) {
      const lines = wrapLabel(label, limit, 9);
      if (lines.length > maxLines || lines.some((line) => line.endsWith("…"))) continue;
      const longest = Math.max(4, ...lines.map((line) => line.length));
      const fontSize = Math.min(30, 164 / (longest * 0.58), 128 / ((lines.length + 1) * 1.15));
      if (fontSize > best.fontSize) best = { lines, fontSize };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

export const FLOW_NODE_WIDTH = 7;

export interface FlowPart extends MorphItem {
  node: LensNode;
  /** Set when this stands for the smaller parts of `node`. */
  folded: number;
  label: string;
  total: number;
  isLeaf: boolean;
  level: number;
  height: number;
  /** Room to the right for the label. */
  labelWidth: number;
  /** Set on money that wasn't spent. It has a colour of its own and nothing further in. */
  tint?: string;
}

interface FlowOptions {
  width: number;
  /** Height the money itself takes up; labels can stretch the whole thing further. */
  moneyHeight: number;
  labelColumn: number;
  slot: number;
  /** More parts than this are folded into one, unless their group is in `unfolded`. */
  maxParts: number;
  unfolded: ReadonlySet<string>;
  /** What came in and wasn't spent, after everything that was. */
  unspent?: { id: string; label: string; total: number; tint: string }[];
}

interface Placed {
  part: Omit<FlowPart, "shape" | "labelWidth">;
  size: number;
  top: number;
  bottom: number;
  children: Placed[];
}

/**
 * Money splitting from left to right, a column per level. Bars are to scale;
 * the space around them grows where labels need it. A part's shape is its x, y
 * and height, then the x and y where its ribbon leaves its parent, then opacity.
 */
export function layoutLensFlow(root: LensShape, options: FlowOptions): { parts: FlowPart[]; height: number } {
  const { width, moneyHeight, labelColumn, slot, maxParts, unfolded, unspent = [] } = options;
  const whole = root.size + unspent.reduce((sum, { total }) => sum + total, 0);
  const scale = moneyHeight / Math.max(whole, 0.01);
  let cursor = 0;
  let columns = 0;

  const place = (shape: LensShape, level: number, folded = 0): Placed => {
    const { node, size } = shape;
    columns = Math.max(columns, level);
    const height = Math.max(1.5, size * scale);
    const isLeaf = folded > 0 || shape.children.length === 0;
    const part = {
      id: folded ? `${node.id}/more` : node.id,
      ancestors: folded ? [node.id, ...ancestorsOf(node)] : ancestorsOf(node),
      node,
      folded,
      label: folded ? `${folded} more` : node.label,
      total: folded ? size : node.total,
      isLeaf,
      level,
      height,
    };
    if (isLeaf) {
      const top = cursor;
      cursor += Math.max(slot, height + 3);
      return { part, size, top, bottom: cursor, children: [] };
    }
    // Folding a single part wouldn't save any room.
    const most = level === 0 ? maxParts * 2 : maxParts;
    const keeps = unfolded.has(node.id) || shape.children.length <= most + 1 ? shape.children.length : most;
    const rest = shape.children.slice(keeps);
    const children = shape.children.slice(0, keeps).map((child) => place(child, level + 1));
    if (rest.length > 0) {
      const restSize = rest.reduce((sum, child) => sum + child.size, 0);
      children.push(place({ node, children: [], size: restSize }, level + 1, rest.length));
    }
    if (level === 0) {
      for (const { id, label, total, tint } of unspent) {
        const { part, ...rest } = place({ node: { ...node, id, label, total, parent: node, depth: 1, children: [], purchases: [] }, children: [], size: total }, 1);
        children.push({ ...rest, part: { ...part, tint } });
      }
    }
    cursor += level === 0 ? 0 : 7;
    return { part, size, top: children[0].top, bottom: children[children.length - 1].bottom, children };
  };
  const placed = place({ ...root, size: whole }, 0);

  const step = columns > 0 ? (width - labelColumn) / columns : 0;
  const parts: FlowPart[] = [];
  const settle = ({ part, top, bottom, children }: Placed, sourceX: number, sourceY: number) => {
    const x = part.level * step;
    const y = (top + bottom) / 2 - part.height / 2;
    const labelWidth = part.isLeaf ? width - x - FLOW_NODE_WIDTH - 8 : step - FLOW_NODE_WIDTH - 14;
    parts.push({ ...part, labelWidth, shape: [x, y, part.height, sourceX, sourceY, 1] });
    let from = y;
    for (const child of children) {
      settle(child, x + FLOW_NODE_WIDTH, from);
      from += child.size * scale;
    }
  };
  settle(placed, 0, 0);
  return { parts, height: cursor };
}

/** The ribbon from a parent's bar to a part's own. */
export function lensRibbon([x, y, height, sourceX, sourceY]: number[]): string {
  const middle = (sourceX + x) / 2;
  return `M${sourceX},${sourceY}C${middle},${sourceY} ${middle},${y} ${x},${y}V${y + height}C${middle},${y + height} ${middle},${sourceY + height} ${sourceX},${sourceY + height}Z`;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** Break a label into lines of at most `limit` characters, ending in … if it doesn't fit. */
export function wrapLabel(label: string, limit: number, maxLines: number): string[] {
  if (limit < 3) return [];
  const lines: string[] = [];
  for (const word of label.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= limit) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const isCut = lines.length > maxLines;
  return lines.slice(0, maxLines).map((line, index) => {
    const ends = isCut && index === maxLines - 1;
    if (line.length > limit || (ends && line.length + 1 > limit)) return `${line.slice(0, limit - 1).trimEnd()}…`;
    return ends ? `${line}…` : line;
  });
}
