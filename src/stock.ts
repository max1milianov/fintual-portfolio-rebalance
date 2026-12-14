import { InvalidPriceError } from "./errors.js";

const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.]{0,9}$/;

/**
 * Canonical ticker: trimmed, uppercased, 1–10 characters, starting with a
 * letter. Dots are allowed so names like BRK.B fit. The portfolio keys
 * every collection by this form, so "meta" and "META" are one stock.
 */
export function normalizeSymbol(symbol: string): string {
  if (typeof symbol !== "string") {
    throw new Error("Symbol must be a string");
  }
  const normalized = symbol.trim().toUpperCase();
  if (!SYMBOL_PATTERN.test(normalized)) {
    throw new Error(
      `Symbol "${symbol}" is invalid. Use 1–10 characters: letters, digits, and dots, starting with a letter.`,
    );
  }
  return normalized;
}

/**
 * A stock the portfolio can hold or target.
 *
 * The current price is not a property of the stock and it is not looked
 * up from here. Callers pass the last available price in. That keeps
 * market data out of the domain object: a demo, a test, or a quote
 * client decides what "last" means, and this method only accepts or
 * rejects the number it receives.
 *
 * Zero is rejected on purpose. A later target quantity is value / price,
 * and a zero price would make that infinite. A zero print is also not a
 * usable last sale for valuation.
 */
export class Stock {
  readonly symbol: string;

  constructor(symbol: string) {
    this.symbol = normalizeSymbol(symbol);
  }

  currentPrice(lastAvailablePrice: number): number {
    if (!Number.isFinite(lastAvailablePrice) || lastAvailablePrice <= 0) {
      throw new InvalidPriceError(this.symbol, lastAvailablePrice);
    }
    return lastAvailablePrice;
  }

  /** Same contract as {@link currentPrice}. Both names are part of the exercise API. */
  getCurrentPrice(lastAvailablePrice: number): number {
    return this.currentPrice(lastAvailablePrice);
  }
}
