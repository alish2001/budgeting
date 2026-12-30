"use client";

import { useId, useMemo, useState } from "react";
import { motion } from "framer-motion";
import type { BudgetPlan } from "@/types/budget";
import {
  LEFTOVER_ID,
  SHORTFALL_ID,
  layoutFlow,
  ribbonPath,
  type FlowGroup,
} from "@/lib/flow-layout";
import { getTotalIncome } from "@/lib/budget-plan";
import { useElementWidth } from "@/lib/use-element-width";
import { useTweened } from "@/lib/use-tweened";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getGradientEnd, getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { formatPercent, formatWholeMoney } from "@/lib/utils";

const NODE = 8;
// Bars end round, however short they are.
const rounded = (height: number) => Math.min(NODE / 2, height / 2);

interface FlowDiagramProps {
  plan: BudgetPlan;
  /** 1 for monthly amounts, 12 for yearly. */
  multiplier?: number;
}

/** Where every dollar goes: income, then categories, then items. */
export function FlowDiagram({ plan, multiplier = 1 }: FlowDiagramProps) {
  const { designLanguage } = useDesignLanguage();
  const gradientId = useId().replace(/\W/g, "");
  const [containerRef, width] = useElementWidth<HTMLDivElement>();
  const [activeId, setActiveId] = useState<string | null>(null);

  const isCompact = width < 640;
  const layout = useMemo(
    () =>
      layoutFlow(plan, {
        minSlot: isCompact ? 22 : 24,
        leafGap: 2,
        groupGap: isCompact ? 16 : 20,
        minHeight: isCompact ? 460 : 520,
        maxLeaves: isCompact ? 6 : 9,
      }),
    [plan, isCompact],
  );

  const target = useMemo(() => {
    const values: Record<string, number> = {};
    if (!layout) return values;
    values.height = layout.height;
    for (const source of layout.sources) {
      values[`${source.id}.y`] = source.y;
      values[`${source.id}.h`] = source.height;
    }
    for (const group of layout.groups) {
      values[`${group.id}.y`] = group.y;
      values[`${group.id}.h`] = group.height;
      values[`${group.id}.s`] = group.sourceY;
      for (const leaf of group.leaves) {
        values[`${leaf.id}.y`] = leaf.y;
        values[`${leaf.id}.h`] = leaf.height;
        values[`${leaf.id}.l`] = leaf.slotY + leaf.slotHeight / 2;
      }
    }
    return values;
  }, [layout]);
  const tweened = useTweened(target, 0.05);
  // Nodes that appeared this frame aren't in the tween yet.
  const at = (key: string) => tweened[key] ?? target[key] ?? 0;

  // Same base as the plan's own percentages, also when it's overspent.
  const income = getTotalIncome(plan);
  const shareOf = (value: number) =>
    formatPercent((value / (income || layout?.total || 1)) * 100);

  const colorOf = (group: FlowGroup) =>
    group.id === LEFTOVER_ID
      ? "var(--muted-foreground)"
      : group.colorToken
      ? resolveCategoryColor(group.colorToken, group.sortOrder, designLanguage)
      : getUnassignedColor(designLanguage);

  const labelColumn = isCompact ? Math.min(148, width * 0.42) : 250;
  const x0 = isCompact ? 0 : 120;
  const x2 = Math.max(x0 + 80, width - labelColumn);
  const x1 = x0 + (x2 - x0) * (isCompact ? 0.46 : 0.48);

  return (
    <div ref={containerRef} className="w-full">
      {layout && width > 0 && (
        <motion.svg
          width={width}
          height={at("height")}
          role="img"
          aria-label={`Money flow. ${layout.groups
            .map(
              (group) =>
                `${group.label} ${formatWholeMoney(group.value * multiplier)}: ${group.leaves
                  .map((leaf) => `${leaf.label} ${formatWholeMoney(leaf.value * multiplier)}`)
                  .join(", ")}`,
            )
            .join(". ")}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4 }}
          onPointerLeave={() => setActiveId(null)}
          className="block overflow-visible"
        >
          {layout.sources.map((source) => {
            const isShort = source.id === SHORTFALL_ID;
            const y = at(`${source.id}.y`);
            const height = at(`${source.id}.h`);
            return (
              <g key={source.id}>
                <rect
                  x={x0}
                  y={y}
                  width={NODE}
                  height={Math.max(1, height - 1)}
                  rx={rounded(height)}
                  fill={isShort ? "var(--negative)" : "var(--foreground)"}
                />
                {!isCompact && height > 26 && (
                  <text x={x0 - 12} y={y + height / 2} textAnchor="end" fontSize={13}>
                    <tspan fill="var(--foreground)" fontWeight={500}>
                      {source.label.length > 14 ? `${source.label.slice(0, 13)}…` : source.label}
                    </tspan>
                    <tspan x={x0 - 12} dy={17} fill="var(--muted-foreground)" className="tabular-nums">
                      {formatWholeMoney(source.value * multiplier)}
                    </tspan>
                  </text>
                )}
              </g>
            );
          })}

          {layout.groups.map((group, groupIndex) => {
            const color = colorOf(group);
            const end = getGradientEnd(color);
            const fill = `${gradientId}-${groupIndex}`;
            const isLeftover = group.id === LEFTOVER_ID;
            const isGroupActive =
              activeId === group.id || group.leaves.some((leaf) => leaf.id === activeId);
            const opacity = activeId === null || isGroupActive ? 1 : 0.18;
            const y = at(`${group.id}.y`);
            const height = at(`${group.id}.h`);
            let offset = 0;

            return (
              <g key={group.id} style={{ opacity, transition: "opacity 150ms" }}>
                <linearGradient id={`${fill}-in`}>
                  <stop offset="0%" stopColor={color} stopOpacity={isLeftover ? 0.08 : 0.14} />
                  <stop offset="100%" stopColor={color} stopOpacity={isLeftover ? 0.2 : 0.55} />
                </linearGradient>
                <linearGradient id={`${fill}-out`}>
                  <stop offset="0%" stopColor={color} stopOpacity={isLeftover ? 0.2 : 0.55} />
                  <stop offset="100%" stopColor={end} stopOpacity={isLeftover ? 0.08 : 0.22} />
                </linearGradient>
                <linearGradient id={`${fill}-node`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={end} />
                  <stop offset="100%" stopColor={color} />
                </linearGradient>
                <path
                  d={ribbonPath(x0 + NODE, at(`${group.id}.s`), x1, y, Math.max(0.5, height - 1))}
                  fill={`url(#${fill}-in)`}
                  fillOpacity={activeId === null || activeId === group.id ? 1 : 0.7}
                  onPointerEnter={() => setActiveId(group.id)}
                  onClick={() => setActiveId(group.id)}
                />
                {group.leaves.map((leaf) => {
                  const leafHeight = at(`${leaf.id}.h`);
                  const from = y + offset;
                  offset += leafHeight;
                  const labelY = at(`${leaf.id}.l`);
                  const isDimmed = isGroupActive && activeId !== group.id && activeId !== leaf.id;
                  return (
                    <g
                      key={leaf.id}
                      onPointerEnter={() => setActiveId(leaf.id)}
                      onClick={() => setActiveId(leaf.id)}
                      style={{ opacity: isDimmed ? 0.35 : 1, transition: "opacity 150ms" }}
                    >
                      <path
                        d={ribbonPath(x1 + NODE, from, x2, at(`${leaf.id}.y`), Math.max(0.5, leafHeight - 1))}
                        fill={`url(#${fill}-out)`}
                      />
                      <rect
                        x={x2}
                        y={at(`${leaf.id}.y`)}
                        width={NODE}
                        height={Math.max(1.5, leafHeight - 1)}
                        rx={rounded(leafHeight)}
                        fill={isLeftover ? "var(--track)" : end}
                      />
                      <rect
                        x={x2}
                        y={leaf.slotY}
                        width={labelColumn}
                        height={leaf.slotHeight}
                        fill="transparent"
                      />
                      <text x={x2 + NODE + 10} y={labelY} dominantBaseline="central" fontSize={isCompact ? 12 : 13} fill="var(--foreground)">
                        {(() => {
                          // Whatever the amount leaves free, at roughly 7px a character.
                          const amountLength = formatWholeMoney(leaf.value * multiplier).length;
                          const limit = Math.floor((labelColumn - NODE - 22) / 7) - amountLength;
                          return leaf.label.length > limit
                            ? `${leaf.label.slice(0, Math.max(2, limit - 1)).trimEnd()}…`
                            : leaf.label;
                        })()}
                      </text>
                      <text
                        x={width}
                        y={labelY}
                        textAnchor="end"
                        dominantBaseline="central"
                        fontSize={isCompact ? 12 : 13}
                        fill="var(--muted-foreground)"
                        className="tabular-nums"
                      >
                        {activeId === leaf.id && !isCompact
                          ? `${shareOf(leaf.value)} · `
                          : ""}
                        {formatWholeMoney(leaf.value * multiplier)}
                      </text>
                    </g>
                  );
                })}
                <rect x={x1} y={y} width={NODE} height={Math.max(1.5, height - 1)} rx={rounded(height)} fill={isLeftover ? "var(--track)" : `url(#${fill}-node)`} />
                {!isLeftover && height > 14 && (
                  <text
                    x={x1 - 10}
                    y={y + height / 2}
                    textAnchor="end"
                    dominantBaseline="central"
                    fontSize={isCompact ? 12 : 13}
                    fontWeight={600}
                    fill="var(--foreground)"
                    // An outline in the page's colour, for names longer than their band is wide
                    stroke="var(--background)"
                    strokeOpacity={0.55}
                    strokeWidth={4}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {group.label.length > 16 ? `${group.label.slice(0, 15)}…` : group.label}
                    {!isCompact && (
                      <tspan dx={6} fontWeight={400} fillOpacity={0.75}>
                        {shareOf(group.value)}
                      </tspan>
                    )}
                  </text>
                )}
              </g>
            );
          })}
        </motion.svg>
      )}
    </div>
  );
}
