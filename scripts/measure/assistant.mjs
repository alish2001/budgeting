/**
 * What the assistant's purchase tools cost in a real browser, on an account that `seed.ts`
 * filled: requests, bytes, database statements, and time on the server and in the page.
 *
 * `node scripts/measure/assistant.mjs <site> <email> <password> <result.json>`, with a site
 * built and running, DATABASE_URL set, and pg_stat_statements on in that database. The model
 * is played from here, so nothing leaves the computer and every run asks for the same things.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import pg from "pg";

const [site, email, password, output] = process.argv.slice(2);
const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
await database.connect();
const serverPid = Number(execSync("pgrep -f next-server").toString().split("\n")[0]);
const serverCpu = () => {
  // Fields 14 and 15, in hundredths of a second
  const fields = readFileSync(`/proc/${serverPid}/stat`, "utf8").replace(/\(.*\)/, "x").split(" ").map(Number);
  return (fields[13] + fields[14]) * 10;
};

const lastYear = new Date().getFullYear() - 1;
const { rows: labels } = await database.query(
  "select label from transactions where label ~ ' #' and label !~ '^TIM' group by label order by count(*) desc, label limit 100");
const hundred = labels.map(({ label }) => label.toLowerCase());
const group = (shops, rest) => ({ shops, ...rest });
const SCENARIOS = {
  "Groceries last year": [["query_purchases", { queries: [{ text: "groceries", from: `${lastYear}-01-01`, to: `${lastYear}-12-31`, group: "month" }] }]],
  "One shop, 4,000 purchases": [["organize_purchases", { groups: [group(["tim hortons"], { to: "Dining out" })] }]],
  "Undo it": "Undo all of it",
  "Redo it": "Redo",
  "100 shops at once": [["organize_purchases", { groups: [group(hundred.slice(0, 50), { to: "Shopping" }), group(hundred.slice(50), { to: "Dining out" })] }]],
  "Describe 100 shops": [["organize_purchases", { groups: [group(hundred, { kind: ["Shopping", "General"], need: "Want" })] }]],
  "Find and link transfers": [["query_purchases", { transfers: true }], ["organize_purchases", { linkTransfers: true }]],
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const results = {};
let page, cdp, traffic, steps;

async function open() {
  await page?.context().close();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: state });
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  traffic = new Map();
  cdp.on("Network.requestWillBeSent", ({ requestId, request, timestamp }) => {
    const { pathname } = new URL(request.url);
    // The conversation with the model is the same either way
    if (!pathname.startsWith("/api/") || pathname === "/api/assistant" || pathname.startsWith("/api/auth")) return;
    traffic.set(requestId, { path: pathname, method: request.method, up: request.postData?.length ?? 0, start: timestamp, down: 0, plain: 0, isOpen: true });
  });
  cdp.on("Network.dataReceived", ({ requestId, dataLength }) => { const one = traffic.get(requestId); if (one) one.plain += dataLength; });
  cdp.on("Network.responseReceived", ({ requestId, timestamp }) => { const one = traffic.get(requestId); if (one) one.server = timestamp - one.start; });
  const end = ({ requestId, encodedDataLength = 0 }) => { const one = traffic.get(requestId); if (one) Object.assign(one, { down: encodedDataLength, isOpen: false }); };
  cdp.on("Network.loadingFinished", end);
  cdp.on("Network.loadingFailed", end);
  await page.route("**/api/assistant", (route) => {
    if (route.request().method() === "GET") return route.continue();
    const step = steps.shift();
    const chunks = [{ type: "start" }, { type: "start-step" }, ...(step
      ? [{ type: "tool-input-available", toolCallId: crypto.randomUUID(), toolName: step[0], input: step[1] }]
      : [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "All finished" }, { type: "text-end", id: "t" }]),
    { type: "finish-step" }, { type: "finish" }];
    return route.fulfill({
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"].map((data) => `data: ${data}\n\n`).join(""),
    });
  });
  await page.goto(site);
  await page.getByRole("button", { name: "Open the assistant" }).waitFor();
  await quiet();
  await page.getByRole("button", { name: "Open the assistant" }).click();
}

/** Nothing on its way, and nothing about to be. */
async function quiet() {
  for (let still = 0; still < 25;) {
    await page.waitForTimeout(100);
    still = [...traffic.values()].some(({ isOpen }) => isOpen) ? 0 : still + 1;
  }
}

const metric = async (name) => (await cdp.send("Performance.getMetrics")).metrics.find((entry) => entry.name === name).value * 1000;

async function measure(name, act, done) {
  traffic.clear();
  await database.query("select pg_stat_statements_reset()");
  const before = { task: await metric("TaskDuration"), script: await metric("ScriptDuration"), cpu: serverCpu(), at: Date.now() };
  await act();
  await done();
  const answered = Date.now() - before.at;
  await quiet();
  const [{ calls, time }] = (await database.query(
    `select sum(calls)::int as calls, sum(total_exec_time) as time from pg_stat_statements where query !~* 'pg_stat|^(begin|commit|rollback)'`)).rows;
  const requests = [...traffic.values()];
  const sum = (key) => Math.round(requests.reduce((so, one) => so + (one[key] ?? 0), 0) * (key === "server" ? 1000 : 1));
  results[name] = {
    answered, requests: requests.length, up: sum("up"), down: sum("down"), downPlain: sum("plain"), waitingOnServer: sum("server"),
    serverCpu: serverCpu() - before.cpu, statements: calls, databaseTime: Math.round(time),
    page: Math.round(await metric("TaskDuration") - before.task), pageScript: Math.round(await metric("ScriptDuration") - before.script),
    paths: requests.map(({ method, path }) => `${method} ${path}`).reduce((so, path) => ({ ...so, [path]: (so[path] ?? 0) + 1 }), {}),
  };
  console.log(name, JSON.stringify(results[name]));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replace(/\W+/g, "-")}.png` });
}

const first = await browser.newContext();
const login = await first.newPage();
await login.goto(`${site}/sign-in`);
await login.getByLabel("Email").fill(email);
await login.getByLabel("Password", { exact: true }).fill(password);
await login.getByRole("button", { name: "Sign in", exact: true }).click();
await login.waitForURL(`${site}/`);
await login.waitForTimeout(3_000);
const state = await first.storageState();
await first.close();

for (const [name, what] of Object.entries(SCENARIOS)) {
  if (typeof what === "string") {
    if (what === "Redo") await measure(name, () => page.keyboard.press("Control+Shift+z"), () => page.waitForTimeout(300));
    else await measure(name, () => page.getByRole("button", { name: what }).click(), () => page.waitForTimeout(300));
    continue;
  }
  await open();
  steps = [...what];
  await measure(name, async () => {
    const field = page.getByLabel("Ask the assistant");
    await field.fill(name);
    await field.press("Enter");
  }, () => page.getByText("All finished").waitFor({ timeout: 300_000 }));
}
if (output) writeFileSync(output, JSON.stringify(results, null, 2));
await browser.close();
await database.end();
