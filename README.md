# Portfolio rebalance

A small TypeScript exercise: given a portfolio of stocks and a target mix, propose the buys and sells that would bring the holdings onto that mix.

The problem statement:

> You're building a portfolio management module, part of a personal investments and trading app. Construct a simple Portfolio class that has a collection of Stocks. Assume each Stock has a "Current Price" method that receives the last available price. Also, the Portfolio class has a collection of "allocated" Stocks that represents the distribution of the Stocks the Portfolio is aiming (i.e. 40% META, 60% APPL). Provide a portfolio rebalance method to know which Stocks should be sold and which ones should be bought to have a balanced Portfolio based on the portfolio's allocation. Add documentation/comments to understand your thinking process and solution.

The sample in that brief writes `APPL`. The runnable example uses the listed ticker `AAPL`. Any symbol that passes validation works, including `APPL` if a caller really wants that spelling.

## Run

Requires Node.js 20 or newer.

```bash
npm install
npm test
npm run typecheck
npm run example
```

`npm test` runs the vitest suite. `npm run example` prints two rebalances from `src/example.ts`. Prices in that file are made up so the arithmetic is easy to check. They are not market data, and they are not stored inside `Stock`.

## Worked example

Hold 10 META and 10 AAPL. Both last prices are $100, so the book is worth $2,000 and each name is 50% of it. The target is 40% META and 60% AAPL.

| Side | Symbol | Shares | Price | Notional | Position | Weight |
| --- | --- | --- | --- | --- | --- | --- |
| Sell | META | 2 | 100 | 200 | 10 → 8 | 50% → 40% |
| Buy | AAPL | 2 | 100 | 200 | 10 → 12 | 50% → 60% |

The sell raises the $200 the buy spends. Nothing is left over.

A second case is in the example script: GOOG is held but not in the target, so it is sold, and AAPL is in the target but not held, so it is bought.

## Model

`Stock` is a symbol plus `currentPrice(lastAvailablePrice)` / `getCurrentPrice(lastAvailablePrice)`. The method receives the last price. It does not call a market and it does not remember a previous quote. It rejects a price that is not a finite number greater than zero.

`PriceSource` is injected into `Portfolio`. On each `rebalance` the portfolio asks the source for a last price and passes that number into the stock. `StaticPriceSource` is the in-memory implementation used by the example and the tests. A quote client would be another implementation of the same interface.

`Portfolio` keeps three collections:

- stocks it can value (`addStock`)
- share quantities held (`setHolding`)
- allocated stocks, as percentages of market value (`setAllocation`)

`rebalance()` returns instructions. It does not change holdings and it does not send orders.

```ts
const prices = new StaticPriceSource({ META: 100, AAPL: 100 });
const portfolio = new Portfolio(prices)
  .addStock(new Stock("META"))
  .addStock(new Stock("AAPL"))
  .setHolding("META", 10)
  .setHolding("AAPL", 10)
  .setAllocation({ META: 40, AAPL: 60 });

const { totalValue, trades, residualCash } = portfolio.rebalance();
```

Each trade has `side` (`"buy"` or `"sell"`), `symbol`, `quantity`, `price`, and `notional`, plus the current and target quantity, value, and weight. Sells are listed before buys. Within a side, symbols are alphabetical.

## How a rebalance is computed

1. Take the union of symbols that are held and symbols that are allocated. A stock that is only registered, with no shares and no weight, is ignored.
2. Value each name at `quantity * lastPrice`, rounded to the nearest cent (half up). The sum of those cents is the portfolio value. There is no separate cash input.
3. Give that value out to the target weights with the largest-remainder method, so the integer cent targets sum to the portfolio value exactly. A weight of zero, and a holding that was left out of the allocation, receives nothing.
4. The difference between target cents and current cents is the trade. Positive is a buy, negative is a sell. The notional is that difference in dollars. The share quantity is notional divided by price, rounded to 6 decimal places.

Sizing the trades in cents, rather than rounding share counts independently, is what keeps the buys from costing more than the sells raise.

## Assumptions

**Fractional shares: yes.** A percentage target rarely lands on a whole number of shares. Quantities on the instructions are fractional, at 6 decimal places by default (`quantityDecimals`). The dollar `notional` is the amount of cash the instruction moves. Whole-share rounding was considered and not used: it leaves a cash residual and misses the stated weights even when the prices divide cleanly.

**Cash.** The book is fully invested in the holdings it is given. Sells fund buys. There is no deposit, no withdrawal, and no cash balance to deploy. `residualCash` is sell proceeds minus buy cost. It is `0` unless a one-cent instruction rounds to zero shares and is dropped, which at 6 decimal places starts to matter around a $20,000 price for a one-cent trade. Ordinary prices in the tests do not hit that path.

**Rounding.** Position values and trade notionals are integer cents. Half a cent rounds up (`Math.round` on a non-negative amount). Target cents use largest remainder. When two symbols have the same fractional part, the symbol that sorts first gets the extra cent, so the result does not depend on object-key order. After the conversion to cents, a one-cent drift cannot appear from binary floating point. The conversion itself is not a decimal library: a value such as `1.005` is not exact in IEEE-754 and can round the wrong way. The quotes used here are exact enough. A production ledger would take minor units from the quote feed.

**A holding missing from the allocation is sold.** Its target weight is 0. Leaving it untouched would make the stated percentages false, because those shares would still be part of the portfolio's value.

**An allocated stock with no holding is bought**, as long as the rest of the book has value to fund the purchase. It starts from a quantity of zero.

**Empty portfolio.** No holdings and no value means no trades, including the case where a target mix was saved before any shares were bought. The method does not invent cash to start the allocation.

**Invalid allocation.** Weights are percentages and must be finite and greater than or equal to 0. They must sum to 100 within 0.01 percentage points (inclusive), so `33.33 + 33.33 + 33.33` is accepted and then normalized, and `40 + 50` is not. `0.4 + 0.6` is not a 40/60 mix. A rejected `setAllocation` leaves the previous target in place. A portfolio that has value but no target at all cannot be rebalanced: selling everything for cash is a liquidation, not a target mix.

**Zero price.** `Stock.currentPrice` throws `InvalidPriceError` for zero, negative, and non-finite prices. Rebalance never computes a quantity as value divided by zero. A missing quote throws `UnknownPriceError` from the price source.

**Symbols.** Tickers are trimmed and uppercased. `meta` and `META` are the same stock. The shape is 1–10 characters, starting with a letter, with digits and dots allowed.

**Shorts.** A negative holding is rejected. Rebalance sells down to zero. It does not open a short to reach a weight.

**Out of scope.** Fees, taxes, lot selection, FX, the spread, and sending orders. The same last price is used to value the book and to size the instruction.

## Tests

| Case | What it checks |
| --- | --- |
| Happy path | 10 / 10 at $100 drifts to 40% / 60% by selling 2 META and buying 2 AAPL |
| Empty portfolio | No holdings, or a target with nothing held: no trades |
| Invalid allocation | Sums other than 100, negative weights, and a book with value but no target |
| Buys and sells together | Unlisted GOOG is sold and unheld AAPL is bought in the same result |
| Also covered | Zero price, missing quote, odd-cent fractional buy, already-balanced book, prices read on each call, holdings unchanged by `rebalance` |

## Layout

```
src/stock.ts          symbol and currentPrice / getCurrentPrice
src/price-source.ts   PriceSource and the in-memory demo source
src/money.ts          cents, share rounding, largest remainder
src/portfolio.ts      holdings, allocation, rebalance
src/example.ts        runnable walk-through
src/errors.ts
test/                 vitest
llm-conversation.md   design dialogue for this solution
```

The comments in `src/portfolio.ts` record the same invariants as this file: what has to stay true, and what the empty book, a bad allocation, a missing holding, and a zero price each do.

## Design notes

`llm-conversation.md` is the design dialogue behind these choices: what the brief leaves open, the API, the cash constraint, and the cases the tests lock in. It is a design record. It does not report measured accuracy, latency, or throughput.
