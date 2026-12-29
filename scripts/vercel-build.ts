/**
 * Vercel's build. A preview that has a database gets storage switched on, its tables
 * brought up to date and made-up money to look at. The live site keeps storage off
 * until someone sets NEXT_PUBLIC_BACKEND=on for it.
 */
import { execSync } from "node:child_process";

const run = (command: string) => execSync(command, { stdio: "inherit" });

const { VERCEL_ENV, DATABASE_URL, NEON_AUTH_BASE_URL, BETTER_AUTH_SECRET } = process.env;
const canStore = Boolean(DATABASE_URL && (NEON_AUTH_BASE_URL || BETTER_AUTH_SECRET));
const isPreview = VERCEL_ENV === "preview";
if (isPreview && canStore) process.env.NEXT_PUBLIC_BACKEND = "on";

const isOn = process.env.NEXT_PUBLIC_BACKEND === "on";
if (isOn && !canStore) throw new Error("Storage is on, but its database or login settings are missing");
console.log(isOn ? "Permanent storage: on" : "Permanent storage: off, everything stays in the browser");
if (isPreview && DATABASE_URL && !canStore) {
  console.log("There is a database but no login: tick NEON_AUTH_BASE_URL in Neon, under Integrations > Vercel > Manage > Settings");
}
if (isOn) run(`bun run db ${isPreview ? "sample" : "migrate"}`);
run("bun run build");
