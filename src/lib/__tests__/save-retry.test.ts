import { expect, test } from "bun:test";
import { retryDelay, saveDelay } from "@/lib/save-retry";

test("permanent save failures stop, transient failures back off and stop", () => {
  for (const status of [400, 401, 403, 409, 413, 422])
    expect(retryDelay(0, new Response(null, { status }))).toBeNull();
  expect([0,1,2,3,4].map(i => retryDelay(i))).toEqual([2000,4000,8000,16000,null]);
  for (const value of ["30", new Date(30000).toUTCString()])
    expect(retryDelay(0, new Response(null, { status: 429, headers: { "Retry-After": value } }), 0)).toBe(30000);
});

test("saving stays quick for a person, and slows down when it never ends", () => {
  const now = 60 * 60_000;
  const saves = (count: number, ago = 0) => Array.from({ length: count }, () => now - ago);
  expect(saveDelay([], now)).toBe(900);
  expect(saveDelay(saves(149), now)).toBe(900);
  expect(saveDelay(saves(150), now)).toBe(1800);
  expect(saveDelay(saves(170), now)).toBe(60_000);
  expect(saveDelay(saves(170, 30 * 60_000), now)).toBe(900);

  // A loop that saves whenever it may
  const all: number[] = [];
  for (let at = 0; at < 60 * 60_000; at += saveDelay(all, at)) all.push(at);
  expect(all.length).toBeLessThan(400);
});
