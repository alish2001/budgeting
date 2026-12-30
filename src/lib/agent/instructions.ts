/** For an agent that doesn't look for tools by itself. Pasted by the person, in their own words. */
export const INSTRUCTIONS = `I have Oversight, my budgeting site, open in a browser tab. The page has its own tools for you. Use those instead of clicking around.

Run JavaScript in that tab to see them:
(await document.modelContext.getTools()).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))

And to use one:
await document.modelContext.executeTool((await document.modelContext.getTools()).find(({ name }) => name === "look_at_money"), {})

Start with look_at_money. When the page asks me to confirm something, wait for me. Never press that button yourself, and don't call the tool again while it's waiting.`;
