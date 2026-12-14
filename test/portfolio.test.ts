import { describe, expect, it } from "vitest";
import {
  DuplicateStockError,
  InvalidAllocationError,
  InvalidHoldingError,
  InvalidPriceError,
  Portfolio,
  StaticPriceSource,
  Stock,
  UnknownPriceError,
  UnknownStockError,
  type PriceSource,
} from "../src/index.js";

function book(prices: Readonly<Record<string, number>>): Portfolio {
  const portfolio = new Portfolio(new StaticPriceSource(prices));
  for (const symbol of Object.keys(prices)) {
    portfolio.addStock(new Stock(symbol));
  }
  return portfolio;
}

describe("Portfolio.rebalance", () => {
  it("rebalances a drifted portfolio toward a 40/60 allocation", () => {
    const portfolio = book({ META: 100, AAPL: 100 })
      .setHolding("META", 10)
      .setHolding("AAPL", 10)
      .setAllocation({ META: 40, AAPL: 60 });

    const before = portfolio.listHoldings().map((holding) => [holding.stock.symbol, holding.quantity]);
    const result = portfolio.rebalance();

    expect(result).toEqual({
      totalValue: 2000,
      residualCash: 0,
      trades: [
        {
          symbol: "META",
          side: "sell",
          quantity: 2,
          price: 100,
          notional: 200,
          currentQuantity: 10,
          targetQuantity: 8,
          currentValue: 1000,
          targetValue: 800,
          currentWeightPercent: 50,
          targetWeightPercent: 40,
        },
        {
          symbol: "AAPL",
          side: "buy",
          quantity: 2,
          price: 100,
          notional: 200,
          currentQuantity: 10,
          targetQuantity: 12,
          currentValue: 1000,
          targetValue: 1200,
          currentWeightPercent: 50,
          targetWeightPercent: 60,
        },
      ],
    });
    // The result is a proposal. Holdings stay where the caller left them.
    expect(portfolio.listHoldings().map((holding) => [holding.stock.symbol, holding.quantity])).toEqual(
      before,
    );
  });

  it("returns no trades for an empty portfolio", () => {
    expect(new Portfolio(new StaticPriceSource({})).rebalance()).toEqual({
      totalValue: 0,
      trades: [],
      residualCash: 0,
    });
  });

  it("returns no trades when a target is set but nothing is held", () => {
    const portfolio = book({ META: 100, AAPL: 100 }).setAllocation({ META: 40, AAPL: 60 });
    expect(portfolio.rebalance()).toEqual({
      totalValue: 0,
      trades: [],
      residualCash: 0,
    });
  });

  it("rejects an allocation that does not sum to 100", () => {
    const portfolio = book({ META: 100, AAPL: 100 }).setAllocation({ META: 40, AAPL: 60 });

    expect(() => portfolio.setAllocation({ META: 40, AAPL: 50 })).toThrow(InvalidAllocationError);
    expect(() => portfolio.setAllocation({ META: 70, AAPL: 40 })).toThrow(InvalidAllocationError);
    expect(() => portfolio.setAllocation({ META: 0.4, AAPL: 0.6 })).toThrow(/percentages/);

    // The rejected update must not wipe the valid target already stored.
    expect(portfolio.listAllocation().map((entry) => [entry.stock.symbol, entry.weightPercent])).toEqual([
      ["AAPL", 60],
      ["META", 40],
    ]);
  });

  it("rejects a negative or non-finite weight", () => {
    const portfolio = book({ META: 100, AAPL: 100 });
    expect(() => portfolio.setAllocation({ META: -10, AAPL: 110 })).toThrow(InvalidAllocationError);
    expect(() => portfolio.setAllocation({ META: Number.NaN, AAPL: 100 })).toThrow(InvalidAllocationError);
  });

  it("rejects rebalance when the book has value and no allocation", () => {
    const portfolio = book({ META: 100 }).setHolding("META", 1);
    expect(() => portfolio.rebalance()).toThrow(InvalidAllocationError);
  });

  it("accepts weights that land on the 0.01 tolerance boundary", () => {
    const portfolio = book({ AAA: 1, BBB: 1, CCC: 1 })
      .setHolding("AAA", 100)
      .setHolding("BBB", 100)
      .setHolding("CCC", 100)
      .setAllocation({ AAA: 33.33, BBB: 33.33, CCC: 33.33 });

    const result = portfolio.rebalance();
    const bought = notionals(result.trades, "buy");
    const sold = notionals(result.trades, "sell");
    expect(result.totalValue).toBe(300);
    expect(result.residualCash).toBe(0);
    expect(bought).toBe(sold);
  });

  it("sells an unlisted holding and buys a stock that is not held", () => {
    const portfolio = book({ META: 200, AAPL: 100, GOOG: 100 })
      .setHolding("META", 10)
      .setHolding("GOOG", 10)
      .setAllocation({ META: 40, AAPL: 60 });

    const result = portfolio.rebalance();

    expect(result.totalValue).toBe(3000);
    expect(result.residualCash).toBe(0);
    expect(result.trades.map((trade) => trade.side)).toEqual(["sell", "sell", "buy"]);
    expect(result.trades).toEqual([
      {
        symbol: "GOOG",
        side: "sell",
        quantity: 10,
        price: 100,
        notional: 1000,
        currentQuantity: 10,
        targetQuantity: 0,
        currentValue: 1000,
        targetValue: 0,
        currentWeightPercent: 33.333333,
        targetWeightPercent: 0,
      },
      {
        symbol: "META",
        side: "sell",
        quantity: 4,
        price: 200,
        notional: 800,
        currentQuantity: 10,
        targetQuantity: 6,
        currentValue: 2000,
        targetValue: 1200,
        currentWeightPercent: 66.666667,
        targetWeightPercent: 40,
      },
      {
        symbol: "AAPL",
        side: "buy",
        quantity: 18,
        price: 100,
        notional: 1800,
        currentQuantity: 0,
        targetQuantity: 18,
        currentValue: 0,
        targetValue: 1800,
        currentWeightPercent: 0,
        targetWeightPercent: 60,
      },
    ]);
  });

  it("buys a fractional share when an odd cent is allocated", () => {
    const portfolio = book({ META: 10.01, AAPL: 10 })
      .setHolding("META", 1)
      .setAllocation({ META: 50, AAPL: 50 });

    const result = portfolio.rebalance();
    expect(result.totalValue).toBe(10.01);
    expect(result.residualCash).toBe(0);
    expect(result.trades).toMatchObject([
      { symbol: "META", side: "sell", notional: 5.01, quantity: 0.5005 },
      { symbol: "AAPL", side: "buy", notional: 5.01, quantity: 0.501, currentQuantity: 0 },
    ]);
  });

  it("does nothing when the holdings already match the allocation", () => {
    const portfolio = book({ META: 100, AAPL: 100 })
      .setHolding("META", 4)
      .setHolding("AAPL", 6)
      .setAllocation({ META: 40, AAPL: 60 });

    expect(portfolio.rebalance()).toEqual({
      totalValue: 1000,
      trades: [],
      residualCash: 0,
    });
  });

  it("rejects a zero price instead of dividing by it", () => {
    const portfolio = book({ META: 0 }).setHolding("META", 1).setAllocation({ META: 100 });
    expect(() => portfolio.rebalance()).toThrow(InvalidPriceError);
  });

  it("reads prices from the injected source on each call", () => {
    const quotes = new Map<string, number>([
      ["META", 100],
      ["AAPL", 100],
    ]);
    const prices: PriceSource = {
      lastPrice(symbol: string): number {
        const price = quotes.get(symbol);
        if (price === undefined) {
          throw new UnknownPriceError(symbol);
        }
        return price;
      },
    };
    const portfolio = new Portfolio(prices)
      .addStock(new Stock("META"))
      .addStock(new Stock("AAPL"))
      .setHolding("META", 10)
      .setHolding("AAPL", 10)
      .setAllocation({ META: 40, AAPL: 60 });

    expect(portfolio.rebalance().trades.find((trade) => trade.symbol === "META")?.notional).toBe(200);

    quotes.set("META", 300);
    // 10 * 300 + 10 * 100 = 4000. META's 40% target is 1600, so the sell is 1400.
    const again = portfolio.rebalance();
    expect(again.totalValue).toBe(4000);
    expect(again.trades.find((trade) => trade.symbol === "META")).toMatchObject({
      side: "sell",
      notional: 1400,
      price: 300,
    });
  });

  it("throws when a held symbol has no last price", () => {
    const missing = new Portfolio(new StaticPriceSource({}))
      .addStock(new Stock("META"))
      .setHolding("META", 1)
      .setAllocation({ META: 100 });
    expect(() => missing.rebalance()).toThrow(UnknownPriceError);
  });
});

describe("Portfolio holdings and stocks", () => {
  it("treats different casings as one symbol", () => {
    const portfolio = new Portfolio(new StaticPriceSource({ meta: 100 }))
      .addStock(new Stock("meta"))
      .setHolding("Meta", 2)
      .setAllocation({ META: 100 });

    expect(portfolio.rebalance()).toEqual({
      totalValue: 200,
      trades: [],
      residualCash: 0,
    });
    expect(portfolio.listStocks().map((stock) => stock.symbol)).toEqual(["META"]);
  });

  it("rejects a negative quantity and an unknown symbol", () => {
    const portfolio = book({ META: 100 });
    expect(() => portfolio.setHolding("META", -1)).toThrow(InvalidHoldingError);
    expect(() => portfolio.setHolding("AAPL", 1)).toThrow(UnknownStockError);
    expect(() => portfolio.setAllocation({ AAPL: 100 })).toThrow(UnknownStockError);
    expect(portfolio.listHoldings()).toEqual([]);
  });

  it("rejects a duplicate stock", () => {
    const portfolio = book({ META: 100 });
    expect(() => portfolio.addStock(new Stock("META"))).toThrow(DuplicateStockError);
  });

  it("removes a holding when the quantity is set to zero", () => {
    const portfolio = book({ META: 100, AAPL: 100 }).setHolding("META", 5).setHolding("META", 0);
    expect(portfolio.listHoldings()).toEqual([]);
  });
});

function notionals(trades: ReadonlyArray<{ side: string; notional: number }>, side: string): number {
  return trades.filter((trade) => trade.side === side).reduce((sum, trade) => sum + trade.notional, 0);
}
