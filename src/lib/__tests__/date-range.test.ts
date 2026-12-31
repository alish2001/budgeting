import { describe, expect, test } from "bun:test";
import { describeRange, getMissing, getMonths, getScope, isInRange, rangeBetween, readRange, stepRange } from "@/lib/date-range";

const TODAY = "2027-01-01";
const read = (code: string) => readRange(code, TODAY)!;
const step = (code: string, by: 1 | -1) => stepRange(read(code), by, TODAY)?.code ?? null;

describe("reading a range", () => {
  test("covers whole months and years, and the last three with this one", () => {
    expect(read("2028-02")).toMatchObject({ kind: "month", since: "2028-02-01", until: "2028-02-29" });
    expect(read("2026")).toMatchObject({ kind: "year", since: "2026-01-01", until: "2026-12-31" });
    expect(read("3m")).toMatchObject({ kind: "recent", since: "2026-11-01", until: "2027-01-31" });
    expect(isInRange("2026-11-20", read("2026-10-05..2026-11-20"))).toBe(true);
    expect(isInRange("2026-11-21", read("2026-10-05..2026-11-20"))).toBe(false);
  });

  test("turns away what makes no sense", () => {
    for (const code of ["", "2026-13", "1999", "2026-02-30..2026-03-01", "2026-03-02..2026-03-01", "2026-03-01", "a..b", "2026-01-01..2026-01-02..2026-01-03"]) {
      expect(readRange(code, TODAY)).toBeNull();
    }
  });

  test("two dates that are a month, a year or the last three are called that", () => {
    expect(rangeBetween("2026-11-01", "2026-11-30", TODAY)?.code).toBe("2026-11");
    expect(rangeBetween("2026-01-01", "2026-12-31", TODAY)?.code).toBe("2026");
    expect(rangeBetween("2026-11-01", "2027-01-31", TODAY)?.code).toBe("3m");
    expect(rangeBetween("", "2027-01-31", TODAY)).toBeNull();
  });
});

test("steps by its own length, and not into the future", () => {
  expect(step("2026-12", 1)).toBe("2027-01");
  expect(step("2027-01", 1)).toBeNull();
  expect(step("2027-01", -1)).toBe("2026-12");
  expect(step("2026", -1)).toBe("2025");
  expect(step("3m", -1)).toBe("2026-08-01..2026-10-31");
  expect(step("2026-08-01..2026-10-31", 1)).toBe("3m");
  expect(step("2026-10-05..2026-10-11", 1)).toBe("2026-10-12..2026-10-18");
  expect(step("all", -1)).toBeNull();
});

test("says it the way a person would", () => {
  expect(describeRange(read("2026-12"))).toBe("December 2026");
  expect(describeRange(read("3m"))).toBe("Last 3 months");
  expect(describeRange(read("2026-10-05..2026-11-20"))).toBe("Oct 5 to Nov 20, 2026");
  expect(describeRange(read("2025-12-01..2026-02-28"))).toBe("Dec 2025 to Feb 2026");
});

describe("what to read from the account", () => {
  test("whole months, or everything when that's long", () => {
    expect(getScope(read("2026-12"))).toBe("2026-12");
    expect(getScope(read("2026-10-05..2026-12-02"))).toBe("2026-10..2026-12");
    expect(getScope(read("2020-01-01..2026-01-01"))).toBe("all");
    expect(getScope(read("all"))).toBe("all");
    expect(getMonths("2026-11..2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });

  test("only what isn't here yet", () => {
    expect(getMissing("2026-10..2026-12", new Set(["2026-12"]))).toBe("2026-10..2026-11");
    expect(getMissing("2026-10..2026-12", new Set(["2026-10", "2026-11"]))).toBe("2026-12");
    expect(getMissing("2026-12", new Set(["2026-12"]))).toBeNull();
    expect(getMissing("2026-10..2026-12", new Set(["all"]))).toBeNull();
    expect(getMissing("all", new Set(["2026-12"]))).toBe("all");
  });
});
