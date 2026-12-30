import type { AssistantMessage, ToolName, ToolResult } from "@/lib/assistant/tools";

const DOING: Record<ToolName, string> = {
  open_page: "Opening the page",
  add_items: "Adding to your plan",
  change_items: "Changing your plan",
  add_categories: "Adding categories",
  change_categories: "Changing categories",
  add_assets: "Adding what you own",
  change_assets: "Changing what you own",
  add_debts: "Adding what you owe",
  change_debts: "Changing what you owe",
  remove: "Removing",
  find_purchases: "Looking through your purchases",
  sort_purchases: "Sorting purchases",
  list_shops: "Looking at your shops",
  describe_shops: "Describing shops",
  explore: "Opening Explore",
  try_in_lab: "Playing it through in Lab",
  look_ahead: "Looking ahead",
  undo: "Undoing",
};

export interface Step {
  id: string;
  label: string;
  state: "doing" | "done" | "failed" | "dropped";
}

export type Block = { kind: "words"; id: string; text: string } | { kind: "steps"; id: string; steps: Step[] };

/** What a message says and does, in order, with steps that follow each other kept together. */
export function toBlocks(message: AssistantMessage, isLive: boolean): Block[] {
  const blocks: Block[] = [];
  message.parts.forEach((part, index) => {
    const id = `${message.id}-${index}`;
    if (part.type === "text") {
      if (part.text.trim()) blocks.push({ kind: "words", id, text: part.text });
      return;
    }
    if (!part.type.startsWith("tool-") || !("toolCallId" in part)) return;
    const output = part.state === "output-available" ? (part.output as ToolResult) : null;
    const step: Step = {
      id: part.toolCallId,
      label: output?.did ?? DOING[part.type.slice(5) as ToolName] ?? "Working",
      state: output ? ("problem" in output ? "failed" : "cancelled" in output ? "dropped" : "done")
        : part.state === "output-error" || !isLive ? "dropped" : "doing",
    };
    const last = blocks.at(-1);
    if (last?.kind === "steps") last.steps.push(step);
    else blocks.push({ kind: "steps", id, steps: [step] });
  });
  return blocks;
}
