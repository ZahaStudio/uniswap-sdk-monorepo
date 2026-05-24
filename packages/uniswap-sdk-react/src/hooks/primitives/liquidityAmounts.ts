import type { LiquidityAmountInput } from "@zahastudio/uniswap-sdk";

export function getPositiveLiquidityAmounts(amount0?: bigint, amount1?: bigint): LiquidityAmountInput | undefined {
  if (amount0 !== undefined && amount0 > 0n) {
    if (amount1 !== undefined && amount1 > 0n) {
      return { amount0, amount1 };
    }
    return { amount0 };
  }

  if (amount1 !== undefined && amount1 > 0n) {
    return { amount1 };
  }

  return undefined;
}

export function requirePositiveLiquidityAmounts(amount0?: bigint, amount1?: bigint): LiquidityAmountInput {
  const amounts = getPositiveLiquidityAmounts(amount0, amount1);
  if (!amounts) {
    throw new Error("At least one liquidity amount must be greater than zero.");
  }
  return amounts;
}

export function hasBothLiquidityAmounts(
  amounts: LiquidityAmountInput,
): amounts is { amount0: bigint; amount1: bigint } {
  return amounts.amount0 !== undefined && amounts.amount1 !== undefined;
}
