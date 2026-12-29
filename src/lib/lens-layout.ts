import { hierarchy, pack } from "d3-hierarchy";
import type { LensNode, LensShape } from "@/lib/lens";
import type { MorphItem } from "@/lib/use-morph";

const ancestorsOf = (node: LensNode): string[] =>
  node.parent ? [node.parent.id, ...ancestorsOf(node.parent)] : [];

// ---------------------------------------------------------------------------
// Bubbles
// ---------------------------------------------------------------------------

export interface Bubble extends MorphItem {
  node: LensNode;
  /** Drawn as a ring around its parts. */
  isRing: boolean;
  /** Levels below what's in focus; 0 is the focus itself. */
  level: number;
  /** Where it settles. */
  r: number;
  /** Nearly fills the ring around it, so their labels would collide. */
  isSnug: boolean;
}

/** Circles inside circles, each leaf's area in proportion to what it cost. */
export function layoutBubbles(whole: LensShape, size: number): Bubble[] {
  // A ring around a single bubble would say the same thing twice.
  const unwrap = (shape: LensShape): LensShape => {
    if (shape.children.length === 1) return unwrap(shape.children[0]);
    return { ...shape, children: shape.children.map(unwrap) };
  };
  // The outermost ones keep their own name: "Phone" says more here than "Plan" inside it.
  const shape = {
    ...whole,
    children: whole.children.map((outer) => ({ ...outer, children: unwrap(outer).children })),
  };
  const root = pack<LensShape>()
    .size([size, size])
    .padding((circle) => (circle.depth === 0 ? 6 : 3))(
    hierarchy(shape, ({ children }) => children).sum((part) => (part.children.length > 0 ? 0 : part.size)),
  );
  return root.descendants().map(({ data, x, y, r, depth, children, parent }) => ({
    id: data.node.id,
    ancestors: ancestorsOf(data.node),
    node: data.node,
    isRing: Boolean(children),
    level: depth,
    r,
    isSnug: depth > 1 && r > (parent?.r ?? Infinity) * 0.8,
    shape: [x, y, r, 1],
  }));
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
  const { width, moneyHeight, labelColumn, slot, maxParts, unfolded } = options;
  const scale = moneyHeight / Math.max(root.size, 0.01);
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
    cursor += level === 0 ? 0 : 7;
    return { part, size, top: children[0].top, bottom: children[children.length - 1].bottom, children };
  };
  const placed = place(root, 0);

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
