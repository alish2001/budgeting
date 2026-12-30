import { expect, test } from "bun:test";
import { retryDelay } from "@/lib/save-retry";

test("permanent save failures stop, transient failures back off and stop", () => {
  for (const status of [400, 401, 403, 409, 413, 422])
    expect(retryDelay(0, new Response(null, { status }))).toBeNull();
  expect([0,1,2,3,4].map(i => retryDelay(i))).toEqual([2000,4000,8000,16000,null]);
  for (const value of ["30", new Date(30000).toUTCString()])
    expect(retryDelay(0, new Response(null, { status: 429, headers: { "Retry-After": value } }), 0)).toBe(30000);
});
