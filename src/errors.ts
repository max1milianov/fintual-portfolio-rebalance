/**
 * Errors a caller can branch on. Programmer mistakes (a bad symbol shape)
 * stay plain Errors; these types are the domain failures.
 */
export class PortfolioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidPriceError extends PortfolioError {
  readonly symbol: string;
  readonly price: number;

  constructor(symbol: string, price: number) {
    super(
      `Last available price for ${symbol} must be a finite number greater than 0, received ${String(price)}`,
    );
    this.symbol = symbol;
    this.price = price;
  }
}

export class InvalidAllocationError extends PortfolioError {}

export class InvalidHoldingError extends PortfolioError {}

export class UnknownStockError extends PortfolioError {
  readonly symbol: string;

  constructor(symbol: string) {
    super(
      `No stock named ${symbol} is in this portfolio. Call addStock before holding or allocating it.`,
    );
    this.symbol = symbol;
  }
}

export class DuplicateStockError extends PortfolioError {
  readonly symbol: string;

  constructor(symbol: string) {
    super(`Stock ${symbol} is already in this portfolio.`);
    this.symbol = symbol;
  }
}

export class UnknownPriceError extends PortfolioError {
  readonly symbol: string;

  constructor(symbol: string) {
    super(`No last price is available for ${symbol}.`);
    this.symbol = symbol;
  }
}
