/**
 * Runnable walk-through of the two situations the tests lock in:
 * a drifted 40/60 book, and a book that must both sell an unlisted
 * holding and buy a stock it does not own yet.
 *
 * Prices live only in the StaticPriceSource below. Stock.currentPrice
 * receives them; it does not contain quotes of its own.
 */
import { Portfolio, StaticPriceSource, Stock, type RebalanceResult } from "./index.js";

function dollars(value: number): string {
  return value.toFixed(2);
}

function shares(value: number): string {
  const fixed = value.toFixed(6);
  return fixed.replace(/\.?0+$/, "");
}

function printResult(title: string, result: RebalanceResult): void {
  console.log(title);
  console.log(`Portfolio value: ${dollars(result.totalValue)}`);
  console.log(`Residual cash:   ${dollars(result.residualCash)}`);
  if (result.trades.length === 0) {
    console.log("No trades.");
    console.log("");
    return;
  }

  const header = ["side", "symbol", "shares", "price", "notional", "position", "weight"];
  const rows = result.trades.map((trade) => [
    trade.side.toUpperCase(),
    trade.symbol,
    shares(trade.quantity),
    dollars(trade.price),
    dollars(trade.notional),
    `${shares(trade.currentQuantity)} -> ${shares(trade.targetQuantity)}`,
    `${trade.currentWeightPercent}% -> ${trade.targetWeightPercent}%`,
  ]);
  const widths = header.map((name, index) => {
    const widestCell = rows.reduce((widest, row) => {
      const cell = row[index] ?? "";
      return Math.max(widest, cell.length);
    }, name.length);
    return widestCell;
  });
  const line = (cells: readonly string[]): string =>
    cells.map((cell, index) => cell.padEnd(widths[index] ?? cell.length, " ")).join("  ");

  console.log(line(header));
  for (const row of rows) {
    console.log(line(row));
  }
  console.log("");
}

const driftedPrices = new StaticPriceSource({
  META: 100,
  AAPL: 100,
});
const drifted = new Portfolio(driftedPrices)
  .addStock(new Stock("META"))
  .addStock(new Stock("AAPL"))
  .setHolding("META", 10)
  .setHolding("AAPL", 10)
  .setAllocation({ META: 40, AAPL: 60 });

const driftedResult = drifted.rebalance();
printResult("Drifted book, target 40% META / 60% AAPL", driftedResult);

const driftedSell = driftedResult.trades.find((trade) => trade.side === "sell");
const driftedBuy = driftedResult.trades.find((trade) => trade.side === "buy");
if (
  driftedResult.residualCash !== 0 ||
  driftedSell?.symbol !== "META" ||
  driftedSell.quantity !== 2 ||
  driftedBuy?.symbol !== "AAPL" ||
  driftedBuy.quantity !== 2
) {
  throw new Error("Classic 40/60 example did not produce the expected sell 2 META / buy 2 AAPL");
}

// GOOG is held and is not part of the target, so it is sold.
// AAPL is in the target and is not held, so it is bought.
// The prompt's sample writes "APPL"; this demo uses the listed ticker AAPL.
const mixedPrices = new StaticPriceSource({
  META: 200,
  AAPL: 100,
  GOOG: 100,
});
const mixed = new Portfolio(mixedPrices)
  .addStock(new Stock("META"))
  .addStock(new Stock("AAPL"))
  .addStock(new Stock("GOOG"))
  .setHolding("META", 10)
  .setHolding("GOOG", 10)
  .setAllocation({ META: 40, AAPL: 60 });

const mixedResult = mixed.rebalance();
printResult("Unlisted GOOG and unheld AAPL, target 40% META / 60% AAPL", mixedResult);

const sells = mixedResult.trades.filter((trade) => trade.side === "sell").map((trade) => trade.symbol);
const buys = mixedResult.trades.filter((trade) => trade.side === "buy").map((trade) => trade.symbol);
if (sells.join(",") !== "GOOG,META" || buys.join(",") !== "AAPL" || mixedResult.residualCash !== 0) {
  throw new Error("Mixed example did not sell GOOG and META and buy AAPL");
}
