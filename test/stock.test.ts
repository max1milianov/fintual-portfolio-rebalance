import { describe, expect, it } from "vitest";
import { InvalidPriceError, Stock } from "../src/index.js";

describe("Stock", () => {
  it("normalizes the symbol", () => {
    expect(new Stock(" meta ").symbol).toBe("META");
  });

  it("returns the last available price it receives", () => {
    const stock = new Stock("META");
    expect(stock.currentPrice(100)).toBe(100);
    expect(stock.getCurrentPrice(100)).toBe(100);
    // A second call with a different quote must not reuse the first one.
    expect(stock.currentPrice(125.5)).toBe(125.5);
    expect(stock.getCurrentPrice(90)).toBe(90);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects a last price of %s",
    (price) => {
      const stock = new Stock("META");
      expect(() => stock.currentPrice(price)).toThrow(InvalidPriceError);
      expect(() => stock.getCurrentPrice(price)).toThrow(InvalidPriceError);
    },
  );

  it("names the symbol and the rejected price on the error", () => {
    const error = (() => {
      try {
        new Stock("aapl").currentPrice(0);
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(InvalidPriceError);
    expect(error).toMatchObject({ symbol: "AAPL", price: 0 });
  });
});
