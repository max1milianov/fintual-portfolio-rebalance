import { describe, expect, it } from "vitest";
import { allocateCents, roundHalfUp, toCents } from "../src/money.js";

describe("cents", () => {
  it("converts exact dollar amounts to integer cents", () => {
    expect(toCents(10.01)).toBe(1001);
    expect(toCents(0)).toBe(0);
    expect(toCents(1000)).toBe(100_000);
  });

  it("rounds a half cent up", () => {
    // 2.675 * 100 is exactly 267.5 in this runtime, so half-up is observable.
    expect(toCents(2.675)).toBe(268);
  });

  it("rejects amounts that are not a non-negative market value", () => {
    expect(() => toCents(-1)).toThrow(/non-negative/);
    expect(() => toCents(Number.NaN)).toThrow(/non-finite/);
  });

  it("rounds share quantities half up at the requested precision", () => {
    expect(roundHalfUp(0.501, 6)).toBe(0.501);
    expect(roundHalfUp(4.6666666, 6)).toBe(4.666667);
  });
});

describe("allocateCents", () => {
  it("gives leftover cents to the alphabetically first symbols on a tie", () => {
    // 101 / 3 = 33 remainder 2. Equal fractions, so AAA and BBB each gain a cent.
    const split = allocateCents(101, [
      { symbol: "CCC", weight: 1 },
      { symbol: "AAA", weight: 1 },
      { symbol: "BBB", weight: 1 },
    ]);
    expect(split.get("AAA")).toBe(34);
    expect(split.get("BBB")).toBe(34);
    expect(split.get("CCC")).toBe(33);
    expect(sum(split)).toBe(101);
  });

  it("breaks a 50/50 split of an odd cent toward the earlier symbol", () => {
    const split = allocateCents(1001, [
      { symbol: "META", weight: 50 },
      { symbol: "AAPL", weight: 50 },
    ]);
    expect(split.get("AAPL")).toBe(501);
    expect(split.get("META")).toBe(500);
    expect(sum(split)).toBe(1001);
  });

  it("returns exact shares when the weights divide the cents", () => {
    const split = allocateCents(200_000, [
      { symbol: "META", weight: 40 },
      { symbol: "AAPL", weight: 60 },
    ]);
    expect(split.get("META")).toBe(80_000);
    expect(split.get("AAPL")).toBe(120_000);
  });
});

function sum(cents: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const value of cents.values()) {
    total += value;
  }
  return total;
}
