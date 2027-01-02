import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// Needs a site built with a database and ASSISTANT_MODEL=stand-in: see "Accounts" in .github/workflows/tests.yml
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

const eye = (page: Page) => page.getByRole("button", { name: "Open the assistant" });

async function signUp(page: Page): Promise<string> {
  const email = `${randomUUID()}@example.com`;
  // Sign-ups are limited per address, and these come faster than people do
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/state") && response.request().method() === "PUT" && response.ok());
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await saved;
  return email;
}

/** What `bun run db assistant` does. */
async function give(email: string) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`insert into assistant_access (user_id, is_on, can_manage) select id, true, true from auth_users where email = $1`, [email]);
  await client.end();
}

async function say(page: Page, text: string) {
  const field = page.getByLabel("Ask the assistant");
  await field.fill(text);
  await field.press("Enter");
}

test("isn't there until someone switches it on, and then does things on the page", async ({ page, browser }) => {
  const email = await signUp(page);
  await page.goto("/?view=settings");
  await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  await expect(eye(page)).toBeHidden();
  await expect(page.getByRole("region", { name: "Assistant" })).toBeHidden();
  const refused = await page.evaluate(async () => {
    const { token } = await (await fetch("/api/auth/token")).json();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const messages = [{ id: "1", role: "user", parts: [{ type: "text", text: "Hello" }] }];
    const asked = await fetch("/api/assistant", { method: "POST", headers, body: JSON.stringify({ messages }) });
    const looked = await fetch("/api/assistant/purchases", { method: "POST", headers, body: JSON.stringify({ do: "summary" }) });
    return [asked.status, (await fetch("/api/assistant/people", { headers })).status, looked.status];
  });
  expect(refused).toEqual([403, 403, 403]);

  await give(email);
  await page.goto("/");
  await eye(page).click();
  const savedPlan = () => page.waitForResponse(response => response.url().endsWith("/api/state") &&
    response.request().method() === "PUT" && response.ok());
  const added = savedPlan();
  await say(page, "Add condo 520k and car 18k to my assets");
  await expect(page.getByText("Condo", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your net worth has them now/)).toBeVisible();
  await added;
  const undone = savedPlan();
  await page.getByRole("button", { name: "Undo all of it" }).click();
  await undone;
  await page.reload();
  await expect(eye(page)).toBeVisible();
  await expect(page.getByText("Condo", { exact: true })).toBeHidden();

  // Whoever manages it can give it to someone else
  const other = await browser.newContext();
  await other.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  const theirs = await other.newPage();
  const theirEmail = await signUp(theirs);
  await page.goto("/?view=settings");
  const answered = page.waitForResponse((response) => response.url().endsWith("/api/assistant/people") && response.request().method() === "PUT");
  await page.getByRole("switch", { name: theirEmail }).check();
  expect((await answered).ok()).toBe(true);
  await theirs.goto("/");
  await expect(eye(theirs)).toBeVisible();
  await other.close();
});

test("asks before every change in Manual", async ({ page }) => {
  await give(await signUp(page));
  await page.goto("/");
  await eye(page).click();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await page.getByRole("menuitem", { name: /Manual/ }).click();
  await say(page, "Add condo 520k to my assets");
  await expect(page.getByRole("button", { name: "Yes", exact: true })).toBeVisible();
  await expect(page.getByText("Condo", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByText("Condo", { exact: true })).toBeVisible();
});

test.describe("purchases, in the account instead of on the page", () => {
  const month = (ago: number) => {
    const day = new Date();
    day.setUTCDate(1);
    day.setUTCMonth(day.getUTCMonth() - ago);
    return day.toISOString().slice(0, 7);
  };

  /** Asks the site's own API as whoever is signed in. */
  const callApi = (page: Page, path: string, body?: unknown) => page.evaluate(async ([path, body]) => {
    const { token } = await (await fetch("/api/auth/token")).json();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    return (await fetch(path as string, body ? { method: "PUT", headers, body: JSON.stringify(body) } : { headers })).json();
  }, [path, body] as const);
  const readAll = async (page: Page) => {
    const { spending, currentPlan } = await callApi(page, "/api/state");
    return {
      items: currentPlan.budgetItems.map(({ label }: { label: string }) => label),
      sorted: Object.fromEntries(spending.transactions.map(({ id, target }: { id: string; target?: string }) => [id, target ? spending.names[target]?.at(-1) ?? target : null])),
    };
  };

  /** Plays the AI: each entry is what it asks for in one answer. */
  async function play(page: Page, steps: [string, unknown][]) {
    await page.route("**/api/assistant", (route) => {
      if (route.request().method() === "GET") return route.continue();
      const step = steps.shift();
      const chunks = [{ type: "start" }, { type: "start-step" }, ...(step
        ? [{ type: "tool-input-available", toolCallId: randomUUID(), toolName: step[0], input: step[1] }]
        : [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "All finished" }, { type: "text-end", id: "t" }]),
      { type: "finish-step" }, { type: "finish" }];
      return route.fulfill({
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"].map((data) => `data: ${data}\n\n`).join(""),
      });
    });
  }

  /** Someone with a coffee and a lunch in each of four months. Only the latest is on the page. */
  async function start(page: Page) {
    await give(await signUp(page));
    const { revision } = await callApi(page, "/api/state");
    const upserts = [0, 1, 2, 3].flatMap((ago) => [
      { id: `coffee-${ago}`, date: `${month(ago)}-01`, label: "Corner Coffee", amount: 5 },
      { id: `lunch-${ago}`, date: `${month(ago)}-01`, label: "Noodle House", amount: 20 },
    ]);
    await callApi(page, "/api/state", { revision, scoped: true, patch: { upserts, deletes: [] } });
    await page.goto(`/?view=transactions`);
    await expect(page.getByText("Corner Coffee").first()).toBeVisible();
    const sent: string[] = [];
    page.on("request", (request) => {
      const { pathname, search } = new URL(request.url());
      if (pathname === "/api/state") sent.push(`${request.method()} ${search}${/"upserts":\[\{/.test(request.postData() ?? "") ? " with purchases" : ""}`);
    });
    return sent;
  }
  const FUND = [
    ["change_plan", { changes: [{ do: "add", what: "spending", name: "Coffee fund", amount: 40, in: "Wants" }] }],
    ["organize_purchases", { groups: [{ shops: ["corner coffee"], to: "Coffee fund" }] }],
  ] satisfies [string, unknown][];
  const everyMonth = (coffee: string | null) => Object.fromEntries([0, 1, 2, 3].flatMap((ago) => [[`coffee-${ago}`, coffee], [`lunch-${ago}`, null]]));

  test("a request that changes the plan and purchases goes back and comes again as one", async ({ page }) => {
    const sent = await start(page);
    await play(page, [...FUND]);
    await eye(page).click();
    await say(page, "Put my coffees in a coffee fund");
    await expect(page.getByText("All finished")).toBeVisible();
    await expect.poll(() => readAll(page)).toMatchObject({ items: ["Coffee fund"], sorted: everyMonth("Coffee fund") });

    await page.getByRole("button", { name: "Undo all of it" }).click();
    await expect.poll(() => readAll(page)).toEqual({ items: [], sorted: everyMonth(null) });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => readAll(page)).toEqual({ items: ["Coffee fund"], sorted: everyMonth("Coffee fund") });
    await page.waitForTimeout(1500);
    // Neither read all of it nor sent what the account did by itself
    expect(sent.filter((request) => request.includes("all") || request.includes("with purchases"))).toEqual([]);
    await page.goto("/");
    await expect(page.getByText("Coffee fund").first()).toBeVisible();
  });

  test("a pasted loan is shown, saved and then there, in net worth and in the plan", async ({ page }) => {
    await start(page);
    const loan = { borrowed: 48_000, interest: 6.99, months: 48, events: [{ what: "lump sum", on: "2024-01-20", amount: 20_000 }] };
    const bought = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    await play(page, [
      ["change_past", { look: true }],
      ["change_past", { save: [{ what: "car", name: "Camper van", on: bought, price: 60_000, loan: { ...loan, events: [] } }, { what: "loan", name: "Boat loan", on: "2023-01-10", loan: { ...loan, events: [...loan.events, { what: "paid off", on: "2024-06-01" }] } }] }],
    ]);
    await eye(page).click();
    await say(page, "Here is my credit report. SIN 046 454 286");
    await expect(page.getByText("SIN [hidden]")).toBeVisible();
    await expect(page.getByText(/Boat loan.*paid off Jun 1, 2024/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("All finished")).toBeVisible();
    await expect(page.getByRole("button", { name: "Rewind" })).toBeVisible();
    await page.goto("/");
    await expect(page.getByText("Camper van loan").first()).toBeVisible();
    await expect(page.getByText("Boat loan")).toBeHidden();
    await page.goto("/rewind");
    await expect(page.getByText("Camper van").first()).toBeVisible();
  });

  test("goes to a day in Rewind, stays there with the conversation and shows what it adds", async ({ page }) => {
    await start(page);
    await page.goto("/rewind");
    await page.getByRole("button", { name: "Add to the past" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("What is it?").last().fill("Cabin");
    await dialog.getByLabel("What it cost").fill("50000");
    await dialog.getByLabel("When", { exact: true }).fill("2024-03-15");
    await dialog.getByRole("button", { name: "Add it" }).click();
    await expect(dialog).toBeHidden();

    await page.goto("/");
    const asked: string[] = [];
    page.on("request", (request) => { if (request.url().endsWith("/api/money/rewind")) asked.push(request.url()); });
    await eye(page).click();
    // The stand-in on the server picks the tool, so its rules let the day through as well
    await say(page, "What was I worth on 2024-06-20?");
    await expect(page.getByText(/It was \$[\d,]+ then/)).toBeVisible();
    await expect(page).toHaveURL(/view=rewind/);
    const date = page.getByRole("slider", { name: "Date" });
    await expect(date).toHaveAttribute("aria-valuetext", /^2024-06-2/);
    await expect(page.getByRole("button", { name: /^Cabin/ })).toBeVisible();
    await say(page, "What was I worth on 2024-09-01?");
    await expect(date).toHaveAttribute("aria-valuetext", /^2024-09-0/);
    // The chat keeps only the latest answer open
    await expect(page.getByText("Went to Sep")).toBeVisible();
    await expect(page.getByText(/It was \$[\d,]+ then.* today\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();
    expect(asked).toHaveLength(1);

    await play(page, [["change_past", { look: true }], ["change_past", { save: [{ what: "car", name: "Old van", on: "2024-05-01", price: 9_000 }] }]]);
    await say(page, "I also bought a van for 9,000 in May 2024");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("All finished")).toBeVisible();
    await expect(page).toHaveURL(/view=rewind/);
    await expect(page.getByRole("button", { name: /^Old van/ })).toBeVisible();
    await expect(date).toHaveAttribute("aria-valuetext", /^2024-09-0/);
  });

  test("shows a kind in Flow for the days that were asked for, reading only those", async ({ page }) => {
    const sent = await start(page);
    await play(page, [["show", { page: "flow", range: month(2), kind: ["Coffee"] }]]);
    await eye(page).click();
    await say(page, "Show my coffee two months ago");
    await expect(page.getByText("All finished")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`range=${month(2)}`));
    await expect(page.getByText(/^2 purchases/)).toBeVisible();
    expect(sent.filter((request) => request.includes("all"))).toEqual([]);
  });

  test("undoing keeps what another device changed since", async ({ page, context }) => {
    await start(page);
    await play(page, [...FUND]);
    await eye(page).click();
    await say(page, "Put my coffees in a coffee fund");
    await expect(page.getByText("All finished")).toBeVisible();
    await expect.poll(() => readAll(page)).toMatchObject({ sorted: everyMonth("Coffee fund") });

    const other = await context.newPage();
    await other.goto("/?view=settings");
    const { revision, spending } = await callApi(other, "/api/state");
    const theirs = ["coffee-0", "coffee-2"].map((id) => ({ ...spending.transactions.find((one: { id: string }) => one.id === id), target: "skip" }));
    await callApi(other, "/api/state", { revision, scoped: true, patch: { upserts: theirs, deletes: [] } });

    await page.getByRole("button", { name: "Undo all of it" }).click();
    await expect.poll(() => readAll(page)).toEqual({ items: [], sorted: { ...everyMonth(null), "coffee-0": "skip", "coffee-2": "skip" } });
    // And the page sees it too, without writing its own idea over it
    await page.waitForTimeout(1500);
    expect((await readAll(page)).sorted).toMatchObject({ "coffee-0": "skip", "coffee-1": null, "coffee-2": "skip" });
  });

  test("an answer that got lost doesn’t make it happen twice", async ({ page }) => {
    await start(page);
    await play(page, [...FUND]);
    const ids: string[] = [];
    await page.route("**/api/assistant/purchases", async (route) => {
      const asked = route.request().postDataJSON();
      if (asked.do !== "change") return route.continue();
      ids.push(asked.id);
      if (ids.length > 1) return route.continue();
      await route.fetch();
      return route.abort("connectionreset");
    });
    await eye(page).click();
    await say(page, "Put my coffees in a coffee fund");
    await expect(page.getByText("All finished")).toBeVisible();
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    await expect.poll(() => readAll(page)).toMatchObject({ sorted: everyMonth("Coffee fund") });
    await page.getByRole("button", { name: "Undo all of it" }).click();
    await expect.poll(() => readAll(page)).toEqual({ items: [], sorted: everyMonth(null) });
  });

  test("an undo from while the connection was gone arrives later", async ({ page, context }) => {
    await start(page);
    await play(page, [...FUND]);
    await eye(page).click();
    await say(page, "Put my coffees in a coffee fund");
    await expect(page.getByText("All finished")).toBeVisible();
    await expect.poll(() => readAll(page)).toMatchObject({ sorted: everyMonth("Coffee fund") });
    await context.setOffline(true);
    await page.getByRole("button", { name: "Undo all of it" }).click();
    await expect(page.getByText("Not saved to your account yet")).toBeVisible({ timeout: 15_000 });
    await context.setOffline(false);
    await expect.poll(() => readAll(page), { timeout: 20_000 }).toEqual({ items: [], sorted: everyMonth(null) });
    await expect(page.getByText("Not saved to your account yet")).toBeHidden();
  });
});

test("reads attached files on this device, adds a bank export, and hides numbers", async ({ page, context }) => {
  const email = await signUp(page);
  await give(email);
  // A statement, and a scan: the same page as one big picture
  const printer = await context.newPage();
  await printer.setContent("<h1>Statement</h1><p>Card 4111 1111 1111 1111</p><table><tr><td>Nov 2</td><td width=300>LOBLAWS 12</td><td>80.10</td></tr></table>");
  const statement = await printer.pdf();
  const photo = await printer.screenshot();
  await printer.setContent(`<img src="data:image/png;base64,${photo.toString("base64")}">`);
  const scan = await printer.pdf();
  await printer.close();

  await page.goto("/");
  await eye(page).click();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/assistant")) sent.push(request.postData() ?? "");
  });
  const attach = (...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.getByLabel("Files for the assistant").setInputFiles(files);
  const waiting = page.getByRole("list", { name: "Attached files" });

  await attach(
    { name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from("Date,Description,Amount\n2026-11-02,LOBLAWS 12,-80.10\n2026-11-03,Coffee Bar,-4.50\n2026-11-05,PAYROLL,2600.00") },
    { name: "report.docx", mimeType: "", buffer: Buffer.from("PK\u0003\u0004") },
  );
  await expect(waiting.getByText("3 transactions")).toBeVisible();
  await expect(waiting.getByText(/Save it as a PDF or CSV/)).toBeVisible();
  await page.getByRole("button", { name: "Remove report.docx" }).click();
  await say(page, "Import this file");
  await expect(page.getByText("3 added, 0 were there already.")).toBeVisible();
  await expect(page.locator("[data-transaction]")).toHaveCount(3);

  await attach({ name: "statement.pdf", mimeType: "application/pdf", buffer: statement });
  await expect(waiting.getByText("1 page")).toBeVisible();
  await say(page, "What's in this file?");
  await expect(page.getByText("It begins with “1: Page 1”.")).toBeVisible();
  expect(sent.at(-1)).toContain("…1111");
  expect(sent.join()).not.toContain("1111 1111");

  await attach({ name: "photo.png", mimeType: "image/png", buffer: photo }, { name: "scan.pdf", mimeType: "application/pdf", buffer: scan });
  await expect(page.getByText(/Pictures go as they are/)).toBeVisible();
  await expect(waiting.getByText("Picture", { exact: true })).toHaveCount(2);
  // Without a word about what to do
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("I got a picture.")).toBeVisible();
  expect(sent.at(-1)).toContain('"data":"/9j/');
  // What was read for the question before stays behind
  expect(sent.at(-1)).not.toContain("…1111 ");

  await page.getByRole("button", { name: "Show the conversation" }).or(page.getByRole("button", { name: "New conversation" })).first().click();
  await page.getByRole("button", { name: "New conversation" }).click();
  await say(page, "What's in this file?");
  await expect(page.getByText(/I’m a stand-in/)).toBeVisible();
  expect(sent.at(-1)).not.toContain("bank.csv");
});
