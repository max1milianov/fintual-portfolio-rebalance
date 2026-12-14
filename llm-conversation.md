# Design dialogue

This is the design record for the portfolio rebalance exercise in this repository. Each prompt is a question put to an LLM while the solution was still open. Each answer is the reasoning the code follows. It is here so a reviewer can see which questions were asked before the API froze, which alternatives were dropped, and why the tests look the way they do.

It is not a benchmark. There are no accuracy scores, latency figures, or throughput claims in this file, because none were measured.

The brief, unchanged:

> You're building a portfolio management module, part of a personal investments and trading app. Construct a simple Portfolio class that has a collection of Stocks. Assume each Stock has a "Current Price" method that receives the last available price. Also, the Portfolio class has a collection of "allocated" Stocks that represents the distribution of the Stocks the Portfolio is aiming (i.e. 40% META, 60% APPL). Provide a portfolio rebalance method to know which Stocks should be sold and which ones should be bought to have a balanced Portfolio based on the portfolio's allocation. Add documentation/comments to understand your thinking process and solution.

---

## 1. What is actually being asked?

**Prompt**

Restate the brief as a behavior, then list every decision it does not make. Do not write code yet. I want the gaps, not a class diagram.

**Answer**

The behavior is: a portfolio has stocks, some of them in quantities we hold, and a target mix such as 40% META and 60% of another name. Ask for a rebalance and get back which names to sell and which to buy so the holdings match that mix.

The brief does not decide:

1. Whether "40%" is the number `40` or the fraction `0.4`.
2. Whether shares are whole or fractional.
3. Where cash comes from. A portfolio that is 50/50 and wants 40/60 has to sell one name to buy the other. The brief never mentions a cash balance, a deposit, or a withdrawal.
4. What happens to a stock we hold that is not in the target. It can be left alone, or it can be treated as a 0% target and sold. Those are different products.
5. What happens to a target name we do not hold yet. Buying it from zero is the natural reading, but only if something funds the buy.
6. What "current price" receiving "the last available price" means in the signature. The method can take the price as an argument, or it can close over a quote service.
7. Whether prices are allowed to be zero, missing, or stale, and whether the stock stores the last price it saw.
8. Whether `rebalance` mutates the holdings or only proposes trades.
9. What an empty portfolio does, and what happens when the weights do not sum to 100.
10. Rounding. Percentage targets almost never divide a share evenly. Someone has to say whose cent survives.
11. The sample ticker `APPL`. That is not the listed symbol `AAPL`. The code should not special-case either spelling.
12. Fees, taxes, lots, FX, and whether the same price is used to value the book and to size the order. The brief is silent, so those are out unless we drag them in.

Worth deciding before any types: the method returns a proposal. It does not pretend to be a broker.

---

## 2. Lock the product rules

**Prompt**

Recommend one rule for each gap. Prefer the rule that makes the percentages true of the whole portfolio, and say what you rejected.

**Answer**

**Weights are percentages.** `40` and `60`, not `0.4` and `0.6`. The brief says "40% META, 60% APPL". A sum near 1 gets an error that shows the expected shape, so the mistake is obvious.

**Fractional shares: yes.** Rejected alternative: whole shares only. Whole shares leave a cash pile and miss the target whenever price does not divide the target value. The exercise is about the allocation, so the instruction carries a dollar notional and a fractional quantity (6 decimal places). A caller who wants whole shares can round further at execution. This module does not.

**No external cash.** The holdings are the whole book. Sells fund buys. Rejected alternative: a cash sleeve the caller can spend. The brief never introduces one, and adding it would make "empty portfolio with a target" look like "buy the whole allocation", which requires money nobody passed in. An empty book returns no trades.

**A holding left out of the allocation is a 0% target and is sold.** Rejected alternative: leave unlisted holdings untouched and rebalance only the names in the target. That keeps the stated percentages from being true of the portfolio. If half the value sits in an unlisted name, "60% AAPL" is not 60% of the book. Selling the unlisted name is the reading that matches the words "the distribution the portfolio is aiming".

**A target name with no shares is bought from zero**, funded by those sells. Rejected alternative: ignore targets we do not hold, which would make it impossible to enter a new name.

**`rebalance` does not mutate holdings.** Rejected alternative: apply the trades inside the method. The brief asks to "know which stocks should be sold and which ones should be bought". That is a report. Filling orders, partial fills, and failures are a later step. A test should prove the holdings are identical after the call.

**Same last price for valuation and for the instruction.** Fees, taxes, lots, FX, and the spread are out of scope. Saying so in the README is part of the answer, not an omission.

**`APPL` is not rewritten to `AAPL`.** The example uses `AAPL` and the README says why. The validator accepts both.

**Shorts are out.** Negative quantities are rejected. A 0% target sells down to zero and stops.

---

## 3. Where does the price live?

**Prompt**

The brief says each stock has a current-price method that receives the last available price. I also need the price to be injected, not hard-coded inside the method. Propose the API. I do not want `Stock` to call the network, and I do not want `currentPrice()` with no arguments to hide a quote inside the instance.

**Answer**

Split the two jobs.

```ts
interface PriceSource {
  lastPrice(symbol: string): number;
}

class Stock {
  constructor(symbol: string);
  currentPrice(lastAvailablePrice: number): number;
  getCurrentPrice(lastAvailablePrice: number): number;
}
```

`currentPrice` and `getCurrentPrice` are the same contract under both names the brief's wording and the deliverable ask for. The argument is required. The body checks that the number is finite and strictly greater than zero, then returns it. It does not look anything up. A demo price lives in the demo.

`Portfolio` is constructed with a `PriceSource`. When it values a symbol it does:

```ts
const lastAvailablePrice = this.prices.lastPrice(symbol);
const price = stock.currentPrice(lastAvailablePrice);
```

The source is injected at the place that knows about a collection of symbols. The stock still "receives" the price, which is what the brief says. Reading the source on every `rebalance` means a new quote changes the next result without writing a price onto the stock. A test can swap the number in the source and assert the notional changed.

`StaticPriceSource` is a map for tests and the example. A market-data client would be a different class with the same interface. `Stock` does not grow a client later.

Rejected: storing the price on the stock at construction. Then "last available" is frozen, and a rebalance after a move is wrong unless every holder remembers to push a new price in. Also rejected: `currentPrice()` with no argument that closes over the source. That hides the "receives the last available price" part inside the constructor, and it makes the stock harder to test without a fake service.

Zero is an error, not a price. Target quantity is value divided by price. A zero quote would make that infinite, and it is not a usable last sale. Missing quotes throw from the source (`UnknownPriceError`) rather than becoming zero. Those are different failures: "this print is garbage" versus "we have no print".

---

## 4. Shape of the portfolio

**Prompt**

Sketch `Portfolio` so the three collections in the brief are visible: stocks, holdings, allocated stocks. Keep the public surface small. Include the shape of the rebalance result. Do not implement the math yet.

**Answer**

```ts
class Portfolio {
  constructor(prices: PriceSource, options?: {
    quantityDecimals?: number;      // default 6
    allocationTolerance?: number;   // default 0.01 percentage points
  });

  addStock(stock: Stock): this;
  setHolding(symbol: string, quantity: number): this;
  setAllocation(weights: Readonly<Record<string, number>>): this;

  listStocks(): Stock[];
  listHoldings(): Array<{ stock: Stock; quantity: number }>;
  listAllocation(): Array<{ stock: Stock; weightPercent: number }>;

  rebalance(): RebalanceResult;
}

interface RebalanceTrade {
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  notional: number;
  currentQuantity: number;
  targetQuantity: number;
  currentValue: number;
  targetValue: number;
  currentWeightPercent: number;
  targetWeightPercent: number;
}

interface RebalanceResult {
  totalValue: number;
  trades: RebalanceTrade[];
  residualCash: number;
}
```

Holdings and targets store the `Stock` from the collection, not a bare string the caller might typo later. The public lists return those stocks so the collections are inspectable. Internally a map keyed by the normalized symbol is enough.

`setHolding(symbol, 0)` deletes the holding. An absent name means zero shares, not "unknown".

`setAllocation` replaces the whole target. It validates before it discards the previous target, so a bad update does not wipe a good one.

Trades are plain data. Sells come first, because they fund the buys, then each side is alphabetical so a test can use `toEqual` on the array.

`notional` is the cash. `quantity` is the share equivalent. Both are on the trade so a reviewer can see "sell 2 shares" and "sell $200" without re-deriving either.

Symbol rule: trim, uppercase, 1–10 characters, must start with a letter, digits and dots allowed (`BRK.B`). `meta` and `META` are one stock. Invalid shapes are programmer errors (a plain `Error`). Domain failures get their own types: `InvalidPriceError`, `InvalidAllocationError`, `InvalidHoldingError`, `UnknownStockError`, `UnknownPriceError`, `DuplicateStockError`.

---

## 5. Make the buys and sells fund each other

**Prompt**

If I compute a target share count per name and round each count to 6 decimals on its own, the rounded buys can cost more than the rounded sells raise. I do not want a rebalance that quietly needs a cash deposit. Give me an algorithm that is self-funding to the cent, including the odd-cent case of a 50/50 split on a value that is not an even number of cents.

**Answer**

Do the decision in integer cents, and treat share quantities as a display of that decision.

1. Value every symbol in the union of holdings and targets: `cents = round(quantity * price * 100)`, half up, non-negative amounts only. Sum those cents. That sum is the portfolio. There is no cash line to add.
2. If the sum is 0, return no trades. Do this before complaining about a missing allocation, so an empty book is not an error.
3. If the sum is positive and the allocation is empty, throw. Liquidating to cash was not declared as a target.
4. If the stated weights are outside 100 by more than the tolerance, throw. If they are inside the tolerance but not exact (99.99), normalize by using the actual sum as the divisor.
5. Positive weights only enter the split. A stated 0, and any holding that is not in the map, gets a target of 0 cents and will be sold.
6. Largest remainder: each name gets the floor of `totalCents * weight / weightSum`. The leftover cents, which are the fractional parts that were cut off, go one by one to the largest fractional parts. When two fractions tie, the symbol that sorts first wins. That tie-break is arbitrary and it is stable, which is what a test needs. The cent targets then sum to `totalCents` exactly, so in dollar space the signed deltas sum to zero.
7. `deltaCents = targetCents - currentCents`. Drop zeros. A positive delta is a buy of `deltaCents / 100` dollars. A negative delta is a sell of the absolute value. Share quantity is `notional / price`, rounded half up to `quantityDecimals`.
8. `residualCash` is emitted sell cents minus emitted buy cents, converted back to dollars. If every non-zero delta survives the share rounding, the residual is 0.

The odd cent: $10.01 is 1001 cents. A 50/50 target cannot be 500.5 cents each. Floors are 500 and 500, one cent is left, the fractional parts tie, `AAPL` sorts before `META`, so AAPL is targeted at $5.01 and META at $5.00. The test should lock that, including that the buy quantity is fractional (`5.01 / 10`).

Rejected: scale share quantities after independent rounding until the cash matches. That hides the policy and can move a name by more than a cent. Largest remainder moves the book by at most one cent per name away from the exact proportion, and it is easy to explain.

One leftover path stays open on purpose. At 6 decimal places, a one-cent notional in a stock priced above about $20,000 rounds to 0 shares. Emitting "buy 0" is noise. Drop that instruction and let `residualCash` show the cent. The tests use ordinary prices, where this does not happen, and they assert residual 0 so a regression that breaks self-funding fails loudly.

`toCents` is `Math.round(amount * 100)` and it is not a decimal type. `1.005` is not exact in binary and can fall on the wrong side of a half cent. Say that in the comment. Do not pretend the helper is a money library. The quotes in the example are integers, plus one `10.01` case that this runtime represents exactly enough for `Math.round(10.01 * 100)` to be 1001. A production book would ingest minor units from the feed and would not start from a binary float at all.

---

## 6. Walk the edge cases before writing the tests

**Prompt**

For each case, say what `rebalance` or `setAllocation` returns or throws, in one or two sentences. Cases: empty portfolio; allocation set but no shares; weights 40 and 50; weights -10 and 110; weights 0.4 and 0.6; weights 33.33, 33.33, and 33.33; book has value and the allocation was cleared; already on target; held name missing from the target; target name not held; last price 0; last price missing; negative quantity; calling rebalance twice after the source's price changes.

**Answer**

- **Empty portfolio.** No stocks, no holdings, no target. Result is total value 0, no trades, residual 0. Not an error. There is nothing to repair.
- **Allocation set, nothing held.** Same result. The target is stored and waiting. Buying it would require cash, and no cash was supplied. Do not throw. The caller did not do anything invalid; the book is just empty.
- **40 and 50.** `setAllocation` throws `InvalidAllocationError`. The message says the weights must sum to 100 percent and shows the 40/60 shape.
- **-10 and 110.** Throw on the negative weight even though the two numbers sum to 100. A negative weight is not a mix. It would imply a short as a target, which this module does not do.
- **0.4 and 0.6.** Throw. The sum is 1, not 100. The error text says these are percentages, not fractions.
- **33.33 three times.** The sum a person sees is 99.99, which is exactly 0.01 away from 100, so it is inside the default tolerance and must be accepted. Then normalize. The cent split may still move a cent between names. Buys and sells in the result, if any, have equal notionals, and residual cash is 0.
- **Value, and no allocation.** Throw `InvalidAllocationError` from `rebalance`. Distinguish this from the empty book. Once the portfolio is worth something, "no target" is not a request we can satisfy by guessing. Selling everything would be a different operation.
- **Already on target.** No trades, total value unchanged, residual 0. Example: 4 META and 6 AAPL at $100 against 40/60.
- **Held name missing from the target.** It is in the union, its target cents are 0, the trade is a sell of the whole position. It still needs a last price, because its value is part of the book we are redistributing.
- **Target name not held.** Current quantity 0, current value 0. If its target cents are positive, the trade is a buy. It needs a last price too, or we cannot turn cents into shares.
- **Last price 0.** `Stock.currentPrice` throws `InvalidPriceError` during valuation, before any division. Same for negative and non-finite prices. The error carries the symbol and the rejected number.
- **Last price missing.** The source throws `UnknownPriceError`. The portfolio does not substitute a price.
- **Negative quantity.** `setHolding` throws `InvalidHoldingError` and does not record the position.
- **Price changes between calls.** The second `rebalance` values the book with the new number. Nothing on `Stock` caches the first quote. A test that sets META from 100 to 300 and expects the sell notional to move from 200 to 1400 is the proof.

Also: a failed `setAllocation` must leave the previous weights queryable. Build the next map, validate it, and only then replace the stored one.

And: `rebalance` on the happy path must not change `listHoldings()`.

---

## 7. The tolerance bug, found before calling it done

**Prompt**

I am about to assert that 33.33 + 33.33 + 33.33 is accepted. In JavaScript, is `Math.abs((33.33 + 33.33 + 33.33) - 100) > 0.01` true or false? If the naive comparison rejects a sum the README says is valid, fix the comparison, do not loosen the test.

**Answer**

It is true. The sum prints as 99.99, and `Math.abs(99.99 - 100)` is slightly larger than `0.01` because neither 99.99 nor 0.01 is exact in binary. A raw `>` comparison rejects the input the tolerance was written to allow.

Fix the comparison, not the test. Round the summed weights to 6 decimal places, round the absolute distance to 100 the same way, and compare that distance to the tolerance. After rounding, the distance is 0.01, and `0.01 > 0.01` is false, so the boundary is inclusive. A sum of 90 still fails. A sum of 99.98 fails. Document the inclusive boundary next to the constant.

This is the kind of check worth having as a test of its own: three weights of 33.33 on a $300 book must not throw, and whatever trades come out must still be self-funding.

---

## 8. Tests and the example

**Prompt**

List the tests you will actually write. Group them so a reviewer can see the four required cases without reading every assertion: happy path, empty portfolio, invalid allocation, and a result that both buys and sells. Add the tests that protect the rules above, and say what the example script should print. Do not invent performance numbers. There is no load to measure.

**Answer**

Required, each as its own test name:

1. **Happy path.** 10 META and 10 AAPL at $100, target 40/60. Expect total value 2000, residual 0, sell 2 META ($200, position 10 → 8), buy 2 AAPL ($200, position 10 → 12). Then assert `listHoldings()` is unchanged.
2. **Empty portfolio.** A new portfolio with an empty price source returns `{ totalValue: 0, trades: [], residualCash: 0 }`. A second test, next to it: the same when the 40/60 target is set and no shares are held. Both are "empty" in the economic sense. Splitting them stops someone from "fixing" the second by throwing.
3. **Invalid allocation.** 40+50 throws. 70+40 throws. 0.4+0.6 throws and the message says percentages. -10 and `NaN` throw. After a rejection, the previously stored 40/60 is still there. Separately, a holding with no allocation throws on `rebalance`.
4. **Both buys and sells.** 10 META at $200 and 10 GOOG at $100, target 40% META and 60% AAPL. AAPL is not held. GOOG is not in the target. Expect, in order: sell 10 GOOG ($1000), sell 4 META ($800, 10 → 6), buy 18 AAPL ($1800). Residual 0. Value 3000. This is the case that shows an omitted holding and a missing holding in one result. The happy path also buys and sells; this one is the stricter book.

Protecting the other rules:

- Odd cent. 1 META at $10.01, target 50/50 with AAPL at $10. Sell notional $5.01 of META, buy notional $5.01 of AAPL, buy quantity 0.501, residual 0.
- Already balanced. 4 and 6 shares at $100 against 40/60. No trades.
- Zero price on a held name throws `InvalidPriceError` from `rebalance`. Direct unit tests on `Stock` cover 0, negative, `NaN`, and infinities, for both method names.
- Missing quote throws `UnknownPriceError`.
- The mutable source test: first sell notional of META is 200 at price 100; after the source moves META to 300, the next sell notional is 1400 at price 300.
- Casing. `new Stock("meta")`, `setHolding("Meta", 2)`, `setAllocation({ META: 100 })` is a $200 book with no trades.
- Negative quantity and unknown symbol throw, and the holding list stays empty.
- Duplicate `addStock` throws.
- Setting a holding to 0 removes it.
- `allocateCents(101, three equal weights)` gives 34, 34, 33 in symbol order, summing to 101. `allocateCents(1001, AAPL 50, META 50)` gives AAPL 501 and META 500. These lock the tie-break without going through the portfolio.
- `toCents(10.01) === 1001` and `toCents(2.675) === 268` (half up, and 2.675 × 100 is exact in this runtime). `toCents` rejects negatives and `NaN`.
- The 33.33 × 3 case does not throw, total value is 300, residual is 0, and buy notionals equal sell notionals.

The example script builds the happy-path book and the GOOG/AAPL book, prints a small table, and throws if those two results are not the trades above. The printed numbers come from `rebalance()`, not from a hand-written string, so the script fails when the math drifts. Prices are local variables in that file.

No timing test. The algorithm is one pass over the union of the two collections plus a sort of the trades. That is the whole cost model worth stating. There is nothing to report as a measured rate.

---

## 9. Check the result against the brief

**Prompt**

Read the brief one more time and point at the file that satisfies each sentence. Note anything we intentionally did not build.

**Answer**

- "Portfolio class that has a collection of Stocks." `Portfolio` in `src/portfolio.ts`, filled by `addStock`, read back with `listStocks`.
- "Each Stock has a Current Price method that receives the last available price." `Stock.currentPrice` and `Stock.getCurrentPrice` in `src/stock.ts`. The portfolio passes in `PriceSource.lastPrice(symbol)`.
- "A collection of allocated Stocks" at "40% META, 60% APPL." `setAllocation` / `listAllocation`. The example's second ticker is `AAPL`; `APPL` is discussed in the README and is a legal symbol if someone passes it.
- "A portfolio rebalance method to know which stocks should be sold and which should be bought." `Portfolio.rebalance`, trades with `side: "buy" | "sell"`.
- "Documentation/comments to understand your thinking." The file comment and the method comments in `src/portfolio.ts`, the rounding notes in `src/money.ts`, this dialogue, and the assumptions section of the README. They agree with each other. Where they did not, the code was changed (the 99.99 comparison), not the comment.

Intentionally not built: order routing, partial fills, tax lots, fees, FX, a cash wallet, short sales, and any live market connection. `StaticPriceSource` is a test double with a name, not a pretend exchange.

The implementation plan from here was: write `errors`, `money`, `stock`, `price-source`, and `portfolio`; write the tests listed above; run them; then make the example call the same API the tests call.
