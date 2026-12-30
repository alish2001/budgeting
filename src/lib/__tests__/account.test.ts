import { expect, test } from "bun:test";
import { readSubject } from "@/lib/api";
import { redactBudgetFromUrl } from "@/lib/budget-serialization";

test("reads who a token is for, accents and all", () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  expect(readSubject(`${part({ alg: "EdDSA" })}.${part({ sub: "someone", name: "Zoë ✨" })}.x`)).toBe("someone");
  expect(readSubject("junk")).toBeNull();
});

test("keeps reset tokens out of analytics", () => {
  expect(redactBudgetFromUrl("https://x.example/sign-in?reset=&token=abc")).toBe("https://x.example/sign-in?reset=");
});
