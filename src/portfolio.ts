import {
  DuplicateStockError,
  InvalidAllocationError,
  InvalidHoldingError,
  UnknownStockError,
} from "./errors.js";
import { allocateCents, centsToDollars, roundHalfUp, toCents } from "./money.js";
import type { PriceSource } from "./price-source.js";
import { normalizeSymbol, type Stock } from "./stock.js";

/**
 * Portfolio rebalance.
 *
 * The portfolio keeps three collections:
 * - stocks it knows how to value
 * - share quantities currently held
 * - allocated stocks: the percentage mix it is aiming for
 *
 * `rebalance` does not submit orders and does not change holdings. It
 * returns buy and sell instructions that would move the current mix onto
 * the target mix. Filling those instructions belongs to an execution
 * layer that this module does not pretend to be.
 *
 * Assumptions
 *
 * Fractional shares are allowed. A 40% target rarely lands on a whole
 * number of shares. Each instruction carries a dollar notional (the cash
 * to move) and a share quantity equal to that notional divided by the
 * last price, rounded to `quantityDecimals` (default 6).
 *
 * Cash is not an input and shorts are not an output. Holdings are
 * non-negative. The book is fully invested in those holdings. Sells fund
 * buys. Target values are integer cents given out by largest remainder,
 * so they sum to the current market value and the trades are self-funding
 * to the cent. There is no deposit, no withdrawal, and no separate cash
 * balance to deploy. `residualCash` is sell proceeds minus buy cost. It
 * is zero unless a cent-sized instruction rounds to a zero share quantity
 * and is dropped (a one-cent notion at a very high price).
 *
 * Each position is valued at `round(quantity * price)` cents, half up,
 * before targets are computed. From that point the algorithm is integer
 * cents. See `money.ts` for the floating-point limit of that first step.
 *
 * A holding whose symbol is absent from the allocation is targeted at 0%
 * and sold in full. An allocated stock with no holding is bought from a
 * quantity of zero. Leaving an unlisted holding untouched would make the
 * stated percentages false: those shares would still be part of the
 * portfolio's value.
 *
 * Fees, taxes, lot selection, FX, and the spread are out of scope. The
 * last price is used for both valuation and the proposed instruction.
 *
 * Edge cases
 *
 * - Empty portfolio (no holdings and no allocation), or any book whose
 *   rounded market value is zero: no trades. Nothing funds a purchase
 *   and there is nothing to sell. That includes a target mix that was
 *   declared before any shares were bought. We do not invent cash.
 * - Weights that are negative, non-finite, or that sum to something
 *   other than 100 (beyond `allocationTolerance`, default 0.01 percentage
 *   points) are rejected. Weights are percentages: 40 and 60, not 0.4
 *   and 0.6. An empty allocation on a book that has value is also
 *   rejected. Selling everything to cash is a liquidation, not a target mix.
 * - A stock in the allocation with no holding becomes a buy, funded by
 *   sells of whatever is currently overweight or unlisted.
 * - A last price of zero, a negative price, or a non-finite price is
 *   rejected by `Stock.currentPrice` when the portfolio asks for it.
 *   Quantity is never computed as value / 0.
 * - Prices are read from the injected `PriceSource` on every rebalance.
 *   The stock does not cache a quote.
 */

export type TradeSide = "buy" | "sell";

export interface RebalanceTrade {
  symbol: string;
  side: TradeSide;
  /** Positive share count. Fractional shares are allowed. */
  quantity: number;
  /** Last available price per share used to value and size this instruction. */
  price: number;
  /** Dollars to buy or sell. Positive. This is the cash the instruction moves. */
  notional: number;
  currentQuantity: number;
  targetQuantity: number;
  currentValue: number;
  targetValue: number;
  /** Share of current market value, in percent. */
  currentWeightPercent: number;
  /**
   * Weight the caller asked for, in percent. Zero when the holding was
   * omitted from the allocation. This is the stated target, which can
   * differ from `targetValue / totalValue` by less than a cent after
   * largest-remainder allocation, or by a little more when the stated
   * weights summed to 99.99 and were normalized.
   */
  targetWeightPercent: number;
}

export interface RebalanceResult {
  /** Market value of the current holdings, in dollars, after cent rounding. */
  totalValue: number;
  /**
   * Sells first, then buys. Each side is ordered by symbol.
   * Sells are first because their proceeds are what the buys spend.
   */
  trades: RebalanceTrade[];
  /** Sell proceeds minus buy cost, in dollars. See the file comment. */
  residualCash: number;
}

export interface PortfolioOptions {
  /** Decimal places for share quantities on each instruction. Default 6. */
  quantityDecimals?: number;
  /**
   * How far the stated weights may sit from 100 before they are rejected.
   * Default 0.01 percentage points, so 33.33 + 33.33 + 33.33 (99.99) is
   * accepted and then normalized. A sum of 90 is not.
   */
  allocationTolerance?: number;
}

interface ValuedPosition {
  symbol: string;
  quantity: number;
  price: number;
  valueCents: number;
  targetWeightPercent: number;
}

const DEFAULT_QUANTITY_DECIMALS = 6;
const DEFAULT_ALLOCATION_TOLERANCE = 0.01;

export class Portfolio {
  private readonly stocks = new Map<string, Stock>();
  private readonly quantities = new Map<string, number>();
  private readonly weights = new Map<string, number>();
  private readonly quantityDecimals: number;
  private readonly allocationTolerance: number;

  constructor(
    private readonly prices: PriceSource,
    options: PortfolioOptions = {},
  ) {
    if (!prices || typeof prices.lastPrice !== "function") {
      throw new TypeError("Portfolio requires a PriceSource with a lastPrice method");
    }
    const decimals = options.quantityDecimals ?? DEFAULT_QUANTITY_DECIMALS;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 8) {
      throw new RangeError(
        `quantityDecimals must be an integer from 0 to 8, received ${String(decimals)}`,
      );
    }
    const tolerance = options.allocationTolerance ?? DEFAULT_ALLOCATION_TOLERANCE;
    if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance >= 100) {
      throw new RangeError(
        `allocationTolerance must be a finite number in [0, 100), received ${String(tolerance)}`,
      );
    }
    this.quantityDecimals = decimals;
    this.allocationTolerance = tolerance;
  }

  /** Register a stock. Holdings and allocation entries refer to this collection. */
  addStock(stock: Stock): this {
    if (this.stocks.has(stock.symbol)) {
      throw new DuplicateStockError(stock.symbol);
    }
    this.stocks.set(stock.symbol, stock);
    return this;
  }

  /**
   * Set the share quantity currently owned. Zero removes the holding.
   * The stock must already be in the collection. Negative quantities
   * are rejected: this module does not open shorts to reach a target.
   */
  setHolding(symbol: string, quantity: number): this {
    const stock = this.requireStock(symbol);
    if (!Number.isFinite(quantity) || quantity < 0) {
      throw new InvalidHoldingError(
        `Holding for ${stock.symbol} must be a finite quantity greater than or equal to 0, received ${String(quantity)}`,
      );
    }
    if (quantity === 0) {
      this.quantities.delete(stock.symbol);
    } else {
      this.quantities.set(stock.symbol, quantity);
    }
    return this;
  }

  /**
   * Replace the target allocation. Keys are stock symbols, values are
   * percentages of portfolio market value and must sum to 100 within
   * tolerance. An empty object clears the target.
   *
   * Validation happens before the previous target is discarded, so a
   * rejected update leaves the stored allocation as it was.
   */
  setAllocation(weights: Readonly<Record<string, number>>): this {
    const next = new Map<string, number>();
    for (const [rawSymbol, weight] of Object.entries(weights)) {
      const stock = this.requireStock(rawSymbol);
      if (!Number.isFinite(weight) || weight < 0) {
        throw new InvalidAllocationError(
          `Weight for ${stock.symbol} must be a finite percentage greater than or equal to 0, received ${String(weight)}`,
        );
      }
      next.set(stock.symbol, weight);
    }
    if (next.size > 0) {
      this.assertWeightsSumTo100(next);
    }
    this.weights.clear();
    for (const [symbol, weight] of next) {
      this.weights.set(symbol, weight);
    }
    return this;
  }

  /** Stocks in the collection, ordered by symbol. */
  listStocks(): Stock[] {
    return [...this.stocks.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  /** Current holdings. A stock with no shares is absent, not listed at zero. */
  listHoldings(): Array<{ stock: Stock; quantity: number }> {
    return [...this.quantities.entries()]
      .map(([symbol, quantity]) => {
        const stock = this.stocks.get(symbol);
        if (!stock) {
          throw new UnknownStockError(symbol);
        }
        return { stock, quantity };
      })
      .sort((a, b) => a.stock.symbol.localeCompare(b.stock.symbol));
  }

  /**
   * Allocated stocks and the percentage each one is aiming for.
   * Omitted holdings are not listed here; their target is implicitly 0.
   */
  listAllocation(): Array<{ stock: Stock; weightPercent: number }> {
    return [...this.weights.entries()]
      .map(([symbol, weightPercent]) => {
        const stock = this.stocks.get(symbol);
        if (!stock) {
          throw new UnknownStockError(symbol);
        }
        return { stock, weightPercent };
      })
      .sort((a, b) => a.stock.symbol.localeCompare(b.stock.symbol));
  }

  rebalance(): RebalanceResult {
    const positions = this.valuePositions();
    const totalCents = positions.reduce((sum, position) => sum + position.valueCents, 0);

    // No market value means there is nothing to sell and nothing to buy
    // with. A stored target does not change that: we will not assume a
    // cash deposit that the caller did not provide.
    if (positions.length === 0 || totalCents === 0) {
      return { totalValue: 0, trades: [], residualCash: 0 };
    }

    if (this.weights.size === 0) {
      throw new InvalidAllocationError(
        "Portfolio has value but no target allocation. Set percentage weights that sum to 100 before rebalancing.",
      );
    }

    // setAllocation already enforces this. Checked again so the decision
    // point states the invariant it relies on.
    this.assertWeightsSumTo100(this.weights);

    const positiveWeights = [...this.weights.entries()]
      .filter((entry): entry is [string, number] => entry[1] > 0)
      .map(([symbol, weight]) => ({ symbol, weight }));

    // Names with a stated weight of 0, and holdings missing from the
    // allocation entirely, receive no target cents and are sold.
    const targetCentsBySymbol = allocateCents(totalCents, positiveWeights);

    const trades: RebalanceTrade[] = [];
    // Count only instructions we actually emit. Dropped zero-quantity
    // trades leave a cent on one side, which shows up as residual cash.
    let sellCents = 0;
    let buyCents = 0;
    for (const position of positions) {
      const targetCents = targetCentsBySymbol.get(position.symbol) ?? 0;
      const deltaCents = targetCents - position.valueCents;
      if (deltaCents === 0) {
        continue;
      }

      const notionalCents = Math.abs(deltaCents);
      const notional = centsToDollars(notionalCents);
      const quantity = roundHalfUp(notional / position.price, this.quantityDecimals);
      // A one-cent trade in a stock priced above about $20,000 rounds to
      // zero shares at 6 decimal places. Drop it and let residualCash
      // carry the cent rather than emit a zero-quantity order.
      if (quantity === 0) {
        continue;
      }

      const side: TradeSide = deltaCents > 0 ? "buy" : "sell";
      if (side === "sell") {
        sellCents += notionalCents;
      } else {
        buyCents += notionalCents;
      }

      const targetValue = centsToDollars(targetCents);
      trades.push({
        symbol: position.symbol,
        side,
        quantity,
        price: position.price,
        notional,
        currentQuantity: position.quantity,
        targetQuantity:
          targetCents === 0
            ? 0
            : roundHalfUp(targetValue / position.price, this.quantityDecimals),
        currentValue: centsToDollars(position.valueCents),
        targetValue,
        currentWeightPercent: weightPercent(position.valueCents, totalCents),
        targetWeightPercent: position.targetWeightPercent,
      });
    }

    trades.sort((a, b) => {
      if (a.side !== b.side) {
        return a.side === "sell" ? -1 : 1;
      }
      return a.symbol.localeCompare(b.symbol);
    });

    return {
      totalValue: centsToDollars(totalCents),
      trades,
      // Integer cents, so this is exact. Positive means unsold cash was
      // not redeployed. Negative would mean a buy survived after its
      // funding sell was dropped; ordinary prices do not hit that path.
      residualCash: centsToDollars(sellCents - buyCents),
    };
  }

  /**
   * Union of what we hold and what we aim for. A registered stock that
   * is neither held nor allocated does not affect the book.
   */
  private valuePositions(): ValuedPosition[] {
    const symbols = new Set<string>([...this.quantities.keys(), ...this.weights.keys()]);
    return [...symbols].sort((a, b) => a.localeCompare(b)).map((symbol) => {
      const stock = this.stocks.get(symbol);
      if (!stock) {
        throw new UnknownStockError(symbol);
      }
      // The source is injected here; the stock only receives the number.
      // Reading on every call means a fresh quote changes the next result
      // without anyone writing a price onto the stock.
      const lastAvailablePrice = this.prices.lastPrice(symbol);
      const price = stock.currentPrice(lastAvailablePrice);
      const quantity = this.quantities.get(symbol) ?? 0;
      return {
        symbol,
        quantity,
        price,
        valueCents: toCents(quantity * price),
        targetWeightPercent: this.weights.get(symbol) ?? 0,
      };
    });
  }

  private requireStock(symbol: string): Stock {
    const key = normalizeSymbol(symbol);
    const stock = this.stocks.get(key);
    if (!stock) {
      throw new UnknownStockError(key);
    }
    return stock;
  }

  private assertWeightsSumTo100(weights: ReadonlyMap<string, number>): void {
    let sum = 0;
    for (const weight of weights.values()) {
      sum += weight;
    }
    // Round before comparing. 33.33 + 33.33 + 33.33 is 99.99, but
    // Math.abs(99.99 - 100) is a hair above 0.01 in IEEE-754, which would
    // reject a sum a person would accept at the stated tolerance.
    const roundedSum = Number(sum.toFixed(6));
    const distance = Number(Math.abs(roundedSum - 100).toFixed(6));
    if (distance > this.allocationTolerance) {
      throw new InvalidAllocationError(
        `Allocation weights must sum to 100 percent. Received ${roundedSum}. ` +
          "Weights are percentages, for example { META: 40, AAPL: 60 }, not fractions such as 0.4.",
      );
    }
  }
}

function weightPercent(partCents: number, totalCents: number): number {
  if (totalCents === 0) {
    return 0;
  }
  return roundHalfUp((partCents / totalCents) * 100, 6);
}
