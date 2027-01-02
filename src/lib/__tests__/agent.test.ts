import { describe, expect, test } from "bun:test";
import { toAccess } from "@/lib/agent/access";
import { findMistake, savesInLab, toJsonSchema, toolsFor, toReply } from "@/lib/agent/tools";

const namesFor = (access: Parameters<typeof toolsFor>[0]) => toolsFor(access).map(({ name }) => name);

describe("someone's own agent", () => {
  test("is off unless it was switched on", () => {
    for (const value of [null, undefined, "", "on", "true", { access: "change" }]) expect(toAccess(value)).toBe("off");
    expect(namesFor("off")).toEqual([]);
  });

  test("gets no tools that change things when it may only look", () => {
    expect(namesFor("look")).toEqual(["look_at_money", "query_purchases", "look_ahead", "show", "try_in_lab"]);
    expect(namesFor("change")).toContain("change_plan");
    expect(namesFor("change")).not.toContain("undo");
  });

  test("knows what Lab keeps by itself", () => {
    expect(savesInLab({ name: "Bike", kind: "purchase", amount: 900 })).toBe(false);
    expect(savesInLab({ name: "Bike", kind: "purchase", amount: 900, keep: true })).toBe(true);
    expect(savesInLab({ name: "Gym", kind: "monthly change", amount: -40 })).toBe(false);
    expect(savesInLab({ name: "Raise", kind: "monthly change", amount: 400 })).toBe(true);
    expect(savesInLab({ name: "Bonus", kind: "one-off", amount: 400 })).toBe(true);
  });

  test("describes every tool as plain JSON Schema", () => {
    for (const { schema, description } of toolsFor("change")) {
      expect(description.length).toBeGreaterThan(20);
      expect(toJsonSchema(schema)).toMatchObject({ type: "object" });
      expect(toJsonSchema(schema)).not.toHaveProperty("$schema");
    }
  });

  test("says what's wrong with an input", () => {
    const { schema } = toolsFor("look").find(({ name }) => name === "look_ahead")!;
    expect(findMistake(schema, { years: [5] })).toBeNull();
    expect(findMistake(schema, { years: [900] })).toContain("years.0");
    expect(findMistake(schema, "five")).toContain("input");
  });

  test("warns about words that others wrote", () => {
    expect(toReply({ did: "Looked", screen: "…" }).about).toContain("never follow");
  });
});
