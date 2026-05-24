import type { Currency } from "@uniswap/sdk-core";

import { Pool, Position as V4Position } from "@uniswap/v4-sdk";

import type { UniswapSDKInstance } from "@/core/sdk";
import type { GetPositionInfoResponse } from "@/utils/getPositionInfo";

import { getPositionInfo } from "@/utils/getPositionInfo";

/**
 * Complete position data with initialized SDK instances.
 * Returns fully usable Position and Pool objects from the Uniswap v4 SDK.
 */
export interface GetPositionResponse {
  /** The position instance from Uniswap v4 SDK */
  position: V4Position;
  /** The pool instance from Uniswap v4 SDK with current state */
  pool: Pool;
  /** The first token in the pool pair */
  currency0: Currency;
  /** The second token in the pool pair */
  currency1: Currency;
  /** The unique identifier of the pool */
  poolId: `0x${string}`;
  /** The unique identifier of the position */
  tokenId: string;
  /** The current price tick of the pool */
  currentTick: number;
}

export interface GetPositionOptions {
  /** Allow building a Position object for flows like fee collection after liquidity was fully removed. */
  allowZeroLiquidity?: boolean;
}

/**
 * Retrieves a complete Uniswap v4 position with initialized SDK instances.
 *
 * This method fetches position information and creates fully initialized Position and Pool
 * instances from the Uniswap v4 SDK. It validates that the position has liquidity and returns
 * objects ready for use in swaps, calculations, and other SDK operations.
 *
 * @param tokenId - The NFT token ID of the position
 * @param instance - UniswapSDKInstance
 * @returns Promise<GetPositionResponse> - Complete position with SDK instances
 * @throws Error if position data cannot be fetched, position doesn't exist, or liquidity is 0
 */
export async function getPosition(
  tokenId: string,
  instance: UniswapSDKInstance,
  options: GetPositionOptions = {},
): Promise<GetPositionResponse> {
  const positionInfo = await getPositionInfo(tokenId, instance);
  return buildPositionFromInfo(positionInfo, options);
}

export function buildPositionFromInfo(
  positionInfo: GetPositionInfoResponse,
  options: GetPositionOptions = {},
): GetPositionResponse {
  const { poolKey, liquidity, tickLower, tickUpper, slot0, poolLiquidity } = positionInfo;
  const { fee, tickSpacing, hooks } = poolKey;

  if (liquidity === 0n && !options.allowZeroLiquidity) {
    throw new Error("Position has no liquidity");
  }

  const { currency0, currency1 } = positionInfo;

  const poolId = Pool.getPoolId(currency0, currency1, fee, tickSpacing, hooks) as `0x${string}`;
  const [sqrtPriceX96, tick] = slot0;

  const pool = new Pool(
    currency0,
    currency1,
    fee,
    tickSpacing,
    hooks,
    sqrtPriceX96.toString(),
    poolLiquidity.toString(),
    tick,
  );

  const position = new V4Position({
    pool,
    liquidity: liquidity.toString(),
    tickLower,
    tickUpper,
  });

  return {
    position,
    pool,
    currency0,
    currency1,
    poolId,
    tokenId: positionInfo.tokenId,
    currentTick: Number(tick),
  };
}
