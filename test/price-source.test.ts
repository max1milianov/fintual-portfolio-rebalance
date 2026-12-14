import { describe, expect, it } from "vitest";
import { StaticPriceSource, UnknownPriceError } from "../src/index.js";

describe("StaticPriceSource", () => {
  it("looks up a price by normalized symbol", () => {
    const prices = new StaticPriceSource({ meta: 320 });
    expect(prices.lastPrice("META")).toBe(320);
    expect(prices.lastPrice(" meta ")).toBe(320);
  });

  it("throws when no last price was provided", () => {
    const prices = new StaticPriceSource({ META: 100 });
    expect(() => prices.lastPrice("AAPL")).toThrow(UnknownPriceError);
  });
});
