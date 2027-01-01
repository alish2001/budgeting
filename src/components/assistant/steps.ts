import type { Answer } from "@/lib/assistant/look";
import type { AssistantMessage, ToolName, ToolResult } from "@/lib/assistant/tools";

const DOING: Record<ToolName, string> = {
  show: "Opening the page",
  change_plan: "Changing your plan",
  query_purchases: "Looking through your purchases",
  organize_purchases: "Organizing purchases",
  read_file: "Reading the file",
  add_purchases: "Adding purchases",
  calculate: "Doing the maths",
  try_in_lab: "Playing it through in Lab",
  look_ahead: "Looking ahead",
  change_past: "Looking back",
  undo: "Undoing",
};

export interface Step {
  id: string;
  label: string;
  state: "doing" | "done" | "failed" | "dropped";
}

export type Block = { kind: "words"; id: string; text: string } | { kind: "steps"; id: string; steps: Step[] } | { kind: "answer"; id: string; answer: Answer };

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
    // Only what's worth a picture: the one it was asked to show, or a question with one part
    const answers = (output?.answers as Answer[] | undefined) ?? [];
    const drawn = answers.find(({ title }) => title) ?? (answers.length === 1 ? answers[0] : undefined);
    if (drawn && (drawn.usual || (drawn.group !== "none" && drawn.rows.length > 1 && drawn.rows.length <= 40))) {
      blocks.push({ kind: "answer", id: `${id}-answer`, answer: drawn });
    }
  });
  return blocks;
}
