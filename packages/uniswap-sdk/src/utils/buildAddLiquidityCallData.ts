import type { Pool } from "@uniswap/v4-sdk";
import type { Address, Hex } from "viem";

import { encodeSqrtRatioX96, nearestUsableTick, TickMath } from "@uniswap/v3-sdk";
import { Position, V4PositionManager } from "@uniswap/v4-sdk";

import type { UniswapSDKInstance } from "@/core/sdk";
import type { Permit2BatchSignature } from "@/utils/preparePermit2BatchData";

import { assertBasisPoints, percentFromBips } from "@/helpers/percent";
import { toHexCalldata } from "@/utils/calldata";
import { getDefaultDeadline } from "@/utils/getDefaultDeadline";

export type LiquidityAmountInput =
  | {
      /** Amount of currency0 to add, in smallest units. */
      amount0: bigint;
      amount1?: never;
    }
  | {
      amount0?: never;
      /** Amount of currency1 to add, in smallest units. */
      amount1: bigint;
    }
  | {
      /** Amount of currency0 to add, in smallest units. */
      amount0: bigint;
      /** Amount of currency1 to add, in smallest units. */
      amount1: bigint;
    };

/**
 * Common parameters for building add liquidity call data.
 */
interface BuildAddLiquidityCommonArgs {
  /**
   * The Uniswap v4 pool to add liquidity to.
   */
  pool: Pool;

  /**
   * Lower tick boundary for the position.
   * Defaults to nearest usable MIN_TICK.
   */
  tickLower?: number;

  /**
   * Upper tick boundary for the position.
   * Defaults to nearest usable MAX_TICK.
   */
  tickUpper?: number;

  /**
   * Maximum acceptable slippage for the operation (in basis points).
   * e.g. 50 = 0.5%.
   * Defaults to 50.
   */
  slippageTolerance?: number;

  /**
   * Deadline duration in seconds from current block timestamp.
   * Defaults to the SDK instance's defaultDeadline (600 = 10 minutes).
   */
  deadlineDuration?: number;

  /**
   * Optional Permit2 batch signature for token approvals.
   */
  permit2BatchSignature?: Permit2BatchSignature;
}

/**
 * Mint mode: creates a new position NFT for `recipient`.
 */
interface BuildAddLiquidityMintTarget {
  /**
   * Address that will receive the position (NFT).
   */
  recipient: Address;
  tokenId?: never;
}

/**
 * Increase mode: adds liquidity to the existing position identified by `tokenId`.
 * The provided tick range must match the existing position's range.
 */
interface BuildAddLiquidityIncreaseTarget {
  /**
   * The NFT token ID of the existing position to increase.
   */
  tokenId: string;
  recipient?: never;
}

export type BuildAddLiquidityMintArgs = BuildAddLiquidityCommonArgs &
  BuildAddLiquidityMintTarget &
  LiquidityAmountInput;
export type BuildAddLiquidityIncreaseArgs = BuildAddLiquidityCommonArgs &
  BuildAddLiquidityIncreaseTarget &
  LiquidityAmountInput;

export type BuildAddLiquidityArgs = BuildAddLiquidityMintArgs | BuildAddLiquidityIncreaseArgs;

/**
 * Common result shape for calldata-building functions.
 * Contains the encoded calldata and the native value to send.
 */
export interface BuildCallDataResult {
  /** Encoded calldata for the transaction */
  calldata: Hex;
  /** Amount of native currency to send with the transaction (stringified bigint) */
  value: string;
}

/**
 * Result of building add liquidity call data.
 */
export interface BuildAddLiquidityCallDataResult extends BuildCallDataResult {}

/**
 * Builds the calldata and native value required to add liquidity to a Uniswap v4 pool.
 *
 * Two modes are supported, selected by the target field:
 * - **Mint** (`recipient`): creates a new position NFT owned by `recipient`.
 * - **Increase** (`tokenId`): adds liquidity to an existing position. The provided
 *   `tickLower`/`tickUpper` must match the existing position's range, and pool
 *   creation logic is skipped entirely.
 *
 * This function supports flexible bigint input handling. The caller may specify:
 * - Only `amount0`
 * - Only `amount1`
 * - Or both `amount0` and `amount1`
 *
 * When minting, the behavior depends on whether the pool has existing liquidity:
 *
 * - If the pool **already has liquidity**, only one of the amounts is required.
 *   The other will be computed internally using the current price of the pool.
 *
 * - If the pool **does not have liquidity** (i.e. is being created),
 *   both `amount0` and `amount1` are required in order to compute the initial price
 *   (`sqrtPriceX96`) using `encodeSqrtRatioX96(amount1, amount0)`.
 *
 * - The amounts must match the pool's currency0 and currency1.
 * - The amounts must use the smallest units for the pool's currency0 and currency1.
 *
 * The function also supports optional parameters for tick range, slippage tolerance,
 * deadline, and Permit2 batch signature for token approvals.
 *
 * @param params - The full set of parameters for building the add liquidity calldata.
 * @param instance - UniswapSDKInstance providing access to the connected RPC client.
 *
 * @returns An object containing:
 * - `calldata`: The ABI-encoded calldata for the `mint` operation.
 * - `value`: The native value (in wei, as string) to send with the transaction, if required.
 *
 * @throws If neither `amount0` nor `amount1` is provided.
 * @throws If the pool has no liquidity and only one of the amounts is provided.
 * @throws If tick bounds or permit2 data is invalid during calldata generation.
 * @example
 * ```typescript
 * const params = {
 *   pool: pool,
 *   amount0: parseUnits("100", 6), // 100 USDC
 *   amount1: parseEther("0.04"), // 0.04 WETH
 *   recipient: "0x...",
 *   ... // other optional params
 * };
 *
 * const { calldata, value } = await buildAddLiquidityCallData(params, instance);
 *
 * // Send transaction
 * const tx = await sendTransaction({
 *   to: V4PositionManager.address,
 *   data: calldata,
 *   value: BigInt(value),
 * });
 * ```
 */

export async function buildAddLiquidityCallData(
  params: BuildAddLiquidityArgs,
  instance: UniswapSDKInstance,
): Promise<BuildAddLiquidityCallDataResult> {
  const {
    pool,
    amount0,
    amount1,
    tickLower: tickLowerParam,
    tickUpper: tickUpperParam,
    slippageTolerance = instance.defaultSlippageTolerance,
    deadlineDuration,
    permit2BatchSignature,
  } = params;

  assertBasisPoints(slippageTolerance, "slippageTolerance");

  assertPositiveAmount(amount0, "amount0");
  assertPositiveAmount(amount1, "amount1");

  const deadline = await getDefaultDeadline(instance, deadlineDuration);

  const slippagePercent = percentFromBips(slippageTolerance);
  const isIncrease = params.tokenId !== undefined;
  const createPool = !isIncrease && pool.liquidity.toString() === "0";

  const tickLower = tickLowerParam ?? nearestUsableTick(TickMath.MIN_TICK, pool.tickSpacing);
  const tickUpper = tickUpperParam ?? nearestUsableTick(TickMath.MAX_TICK, pool.tickSpacing);

  if (tickLower >= tickUpper) {
    throw new Error(`tickLower (${tickLower}) must be less than tickUpper (${tickUpper}).`);
  }

  if (tickLower % pool.tickSpacing !== 0) {
    throw new Error(`tickLower (${tickLower}) is not a multiple of tickSpacing (${pool.tickSpacing}).`);
  }
  if (tickUpper % pool.tickSpacing !== 0) {
    throw new Error(`tickUpper (${tickUpper}) is not a multiple of tickSpacing (${pool.tickSpacing}).`);
  }

  let sqrtPriceX96: string | undefined;
  if (createPool) {
    if (amount0 === undefined || amount1 === undefined) {
      throw new Error("Both amount0 and amount1 are required when creating a new pool.");
    }
    sqrtPriceX96 = encodeSqrtRatioX96(amount1.toString(), amount0.toString()).toString();
  }

  // Build position
  let position: Position;
  if (amount0 !== undefined && amount1 !== undefined) {
    position = Position.fromAmounts({
      pool,
      tickLower,
      tickUpper,
      amount0: amount0.toString(),
      amount1: amount1.toString(),
      useFullPrecision: true,
    });
  } else if (amount0 !== undefined) {
    position = Position.fromAmount0({
      pool,
      tickLower,
      tickUpper,
      amount0: amount0.toString(),
      useFullPrecision: true,
    });
  } else if (amount1 !== undefined) {
    position = Position.fromAmount1({
      pool,
      tickLower,
      tickUpper,
      amount1: amount1.toString(),
    });
  } else {
    throw new Error("Invalid input: at least one of amount0 or amount1 must be defined.");
  }

  const commonOptions = {
    deadline: deadline.toString(),
    slippageTolerance: slippagePercent,
    useNative: pool.currency0.isNative ? pool.currency0 : undefined, // Only token0 can be native
    batchPermit: permit2BatchSignature,
  };

  // V4PositionManager.addCallParameters discriminates mint vs increase by the presence of
  // `recipient` vs `tokenId` — passing `recipient` always mints a new position NFT.
  const result =
    params.tokenId !== undefined
      ? V4PositionManager.addCallParameters(position, {
          ...commonOptions,
          tokenId: params.tokenId,
        })
      : V4PositionManager.addCallParameters(position, {
          ...commonOptions,
          recipient: params.recipient,
          createPool,
          sqrtPriceX96,
        });

  return {
    ...result,
    calldata: toHexCalldata(result.calldata),
  };
}

function assertPositiveAmount(amount: bigint | undefined, label: string): void {
  if (amount !== undefined && amount <= 0n) {
    throw new Error(`Invalid ${label}: ${amount}. Must be a positive bigint.`);
  }
}
