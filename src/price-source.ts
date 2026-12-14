import { UnknownPriceError } from "./errors.js";
import { normalizeSymbol } from "./stock.js";

/**
 * Supplies the last available price for a symbol.
 *
 * Injected into the portfolio. Stock.currentPrice receives whatever this
 * returns and is the place that rejects a non-positive quote. Implementations
 * must not invent a price when they have no quote.
 */
export interface PriceSource {
  lastPrice(symbol: string): number;
}

/**
 * In-memory quotes for demos and tests. A trading app would implement
 * PriceSource with its market-data client instead of hard-coding numbers
 * inside Stock or Portfolio.
 */
export class StaticPriceSource implements PriceSource {
  private readonly prices = new Map<string, number>();

  constructor(prices: Readonly<Record<string, number>>) {
    for (const [symbol, price] of Object.entries(prices)) {
      this.prices.set(normalizeSymbol(symbol), price);
    }
  }

  lastPrice(symbol: string): number {
    const key = normalizeSymbol(symbol);
    const price = this.prices.get(key);
    if (price === undefined) {
      throw new UnknownPriceError(key);
    }
    return price;
  }
}
