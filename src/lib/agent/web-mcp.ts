import { toJsonSchema, type AgentTool } from "@/lib/agent/tools";

/**
 * WebMCP: a page offers tools, and the browser's agent calls them. The standard is a draft
 * and has moved twice. Chrome and ChatGPT read `document.modelContext`; the draft has since
 * renamed it to `window.toolManager`. This is the only file that knows either.
 */
type Execute = (input: unknown, signal?: AbortSignal) => Promise<unknown>;

interface ToolManager {
  registerTool: (tool: Record<string, unknown>) => Promise<void>;
}

const getToolManager = () => (window as { toolManager?: ToolManager }).toolManager;

/** Offers the tools until `signal` aborts. */
export async function offerTools(tools: AgentTool[], run: (tool: AgentTool, input: unknown, signal?: AbortSignal) => Promise<unknown>, signal: AbortSignal): Promise<void> {
  const manager = getToolManager();
  // Without support in the browser nothing finds the tools by itself, but an agent that can
  // run scripts in the page, such as Claude in Chrome, can still be told to use them
  if (!document.modelContext) (await import("@w3c/webmcp-polyfill")).installWebMCP();
  if (signal.aborted) return;
  const context = document.modelContext;

  await Promise.all(tools.map(async (tool) => {
    const { name, title, description } = tool;
    const inputSchema = toJsonSchema(tool.schema);
    const execute: Execute = (input, stop) => run(tool, input ?? {}, stop);
    const offers: Promise<unknown>[] = [];
    if (context) {
      offers.push(context.registerTool({
        name, title, description, inputSchema,
        annotations: { readOnlyHint: tool.isReadOnly, untrustedContentHint: true },
        execute: (input: unknown, options?: { signal?: AbortSignal }) => execute(input, options?.signal),
      }, { signal }));
    }
    if (manager) {
      offers.push(manager.registerTool({
        name, signal,
        execute: (input: unknown, options?: { signal?: AbortSignal }) => execute(input, options?.signal),
        naturalLanguageProperties: {
          title, description, inputSchema,
          outputSchema: { type: "object" },
          annotations: { effectHint: tool.isReadOnly ? "none" : "modifies", outputTrustHint: "untrusted", audienceHint: "user" },
        },
      }));
    }
    // One that a browser refuses, or has already, doesn't take the others with it
    for (const { status, ...rest } of await Promise.allSettled(offers)) {
      if (status === "rejected" && !signal.aborted) console.warn(`Agent tool ${name}:`, (rest as PromiseRejectedResult).reason);
    }
  }));
}
