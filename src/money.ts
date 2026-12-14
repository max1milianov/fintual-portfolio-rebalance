/**
 * Cent arithmetic for rebalance.
 *
 * Market values enter as ordinary numbers (dollars per share, share counts)
 * and are converted to integer cents once. Everything after that — target
 * values, buy notionals, sell notionals — stays in cents so a set of trades
 * cannot create or destroy a cent through binary floating point.
 *
 * This is not a decimal library. `toCents` uses Math.round on `amount * 100`.
 * Decimals that are not exact in IEEE-754 (the classic 1.005) can land on
 * the wrong side of a half-cent before that rounding. Quotes in this
 * exercise are exact enough (whole dollars, or a decimal such as 10.01
 * that survives the multiply). A production ledger would take minor units
 * from the quote feed instead of rounding a binary float.
 */

export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new Error(`Cannot convert a non-finite amount to cents (${String(amount)})`);
  }
  if (amount < 0) {
    throw new Error(`Market value must be non-negative, received ${amount}`);
  }
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents)) {
    throw new Error(`Amount ${amount} is outside the safe integer cent range`);
  }
  return cents;
}

export function centsToDollars(cents: number): number {
  return cents / 100;
}

/**
 * Half up (Math.round) for a non-negative number: share quantities and
 * displayed weights. The cash figure on a trade stays in cents; this is
 * only how a share count is shown.
 */
export function roundHalfUp(quantity: number, decimals: number): number {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error(`Value must be a non-negative finite number, received ${String(quantity)}`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 8) {
    throw new Error(`Decimal places must be an integer from 0 to 8, received ${String(decimals)}`);
  }
  const factor = 10 ** decimals;
  return Math.round(quantity * factor) / factor;
}

interface CentSlice {
  symbol: string;
  cents: number;
  /** Fractional part of the exact share, in [0, 1). */
  fraction: number;
}

/**
 * Split `totalCents` across symbols in proportion to `weight` so the
 * integer results sum to `totalCents` exactly.
 *
 * Largest remainder: each symbol receives the floor of its exact share,
 * then leftover cents go to the largest fractional parts. Equal fractions
 * break toward the symbol that sorts first, so the split does not depend
 * on object-key order. Leftover cents are normally fewer than the number
 * of symbols; the loop still cycles in that same order if floating-point
 * error ever leaves more.
 */
export function allocateCents(
  totalCents: number,
  weights: ReadonlyArray<{ symbol: string; weight: number }>,
): Map<string, number> {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error(`totalCents must be a non-negative integer, received ${String(totalCents)}`);
  }
  if (weights.length === 0) {
    if (totalCents !== 0) {
      throw new Error(`Cannot allocate ${totalCents} cents without weights`);
    }
    return new Map();
  }

  const weightSum = weights.reduce((sum, entry) => sum + entry.weight, 0);
  if (!(weightSum > 0)) {
    throw new Error("Cannot allocate cents across non-positive weights");
  }

  const parts: CentSlice[] = weights.map((entry) => {
    const exact = (totalCents * entry.weight) / weightSum;
    const floor = Math.floor(exact);
    return {
      symbol: entry.symbol,
      cents: floor,
      fraction: exact - floor,
    };
  });

  let leftover = totalCents - parts.reduce((sum, part) => sum + part.cents, 0);

  if (leftover < 0) {
    const donors = [...parts].sort(
      (a, b) => b.cents - a.cents || a.symbol.localeCompare(b.symbol),
    );
    for (const donor of donors) {
      if (leftover === 0) {
        break;
      }
      const clawback = Math.min(donor.cents, -leftover);
      donor.cents -= clawback;
      leftover += clawback;
    }
    if (leftover < 0) {
      throw new Error(`Cent allocation overshot by ${-leftover} cents`);
    }
  }

  const receivers = [...parts].sort(
    (a, b) => b.fraction - a.fraction || a.symbol.localeCompare(b.symbol),
  );
  let steps = 0;
  let cursor = 0;
  while (leftover > 0) {
    const receiver = receivers[cursor % receivers.length];
    if (!receiver) {
      throw new Error("Cent allocation has no receivers");
    }
    receiver.cents += 1;
    leftover -= 1;
    cursor += 1;
    steps += 1;
    if (steps > totalCents + receivers.length) {
      throw new Error("Cent allocation did not converge");
    }
  }

  return new Map(parts.map((part) => [part.symbol, part.cents]));
}
