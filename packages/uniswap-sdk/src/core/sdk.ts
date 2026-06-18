import type { Pool, PoolKey } from "@uniswap/v4-sdk";

import { WETH_ADDRESS } from "@uniswap/universal-router-sdk";
import { getUniswapContracts } from "hookmate";
import { type Address, type PublicClient } from "viem";

import { assertBasisPoints } from "@/helpers/percent";
import {
  buildAddLiquidityCallData,
  type BuildAddLiquidityArgs,
  type BuildAddLiquidityCallDataResult,
  type BuildCallDataResult,
} from "@/utils/buildAddLiquidityCallData";
import { buildCollectFeesCallData, type BuildCollectFeesCallDataArgs } from "@/utils/buildCollectFeesCallData";
import {
  buildRemoveLiquidityCallData,
  type BuildRemoveLiquidityCallDataArgs,
} from "@/utils/buildRemoveLiquidityCallData";
import { buildSwapCallData, type BuildSwapCallDataArgs, type BuildSwapCallDataResult } from "@/utils/buildSwapCallData";
import { getPool } from "@/utils/getPool";
import { getPosition, type GetPositionResponse } from "@/utils/getPosition";
import { getPositionInfo, type GetPositionInfoResponse } from "@/utils/getPositionInfo";
import { getPositionWithFees, type GetPositionWithFeesResponse } from "@/utils/getPositionWithFees";
import { getQuote, type QuoteResponse, type SwapQuoteParams } from "@/utils/getQuote";
import { getTickInfo, type GetTickInfoArgs, type TickInfoResponse } from "@/utils/getTickInfo";
import { getTokens, type GetTokensResult } from "@/utils/getTokens";
import { getUncollectedFees, type GetUncollectedFeesResponse } from "@/utils/getUncollectedFees";
import {
  preparePermit2BatchData,
  type PreparePermit2BatchDataArgs,
  type PreparePermit2BatchDataResult,
} from "@/utils/preparePermit2BatchData";

/**
 * Configuration for v4 contracts.
 * Contains addresses for all required Uniswap v4 contracts.
 */
export interface V4Contracts {
  /** Address of the pool manager contract */
  poolManager: Address;
  /** Address of the position manager contract */
  positionManager: Address;
  /** Address of the quoter contract */
  quoter: Address;
  /** Address of the state view contract */
  stateView: Address;
  /** Address of the universal router contract */
  universalRouter: Address;
  /** Address of the Permit2 contract */
  permit2: Address;
  /** Address of the Wrapped Native Token (e.g. WETH, WMATIC, WAVAX) */
  weth: Address;
}

/**
 * Options for creating a UniswapSDK instance.
 */
export interface UniswapSDKOptions {
  /** Optional overrides for contract addresses */
  contracts?: V4Contracts;
  /** Default deadline offset in seconds (default: 600 = 10 minutes) */
  defaultDeadline?: number;
  /** Default slippage tolerance in basis points (default: 50 = 0.5%) */
  defaultSlippageTolerance?: number;
}

/**
 * Internal instance type for UniswapSDK.
 * Represents the state of a single SDK instance.
 */
export interface UniswapSDKInstance {
  /** Viem public client */
  client: PublicClient;
  /** Chain ID */
  chainId: number;
  /** Contract addresses */
  contracts: V4Contracts;
  /** Default deadline offset in seconds */
  defaultDeadline: number;
  /** Default slippage tolerance in basis points */
  defaultSlippageTolerance: number;
}

function resolveHookmateContracts(chainId: number): V4Contracts {
  const uniswapContracts = getUniswapContracts(chainId);

  return {
    poolManager: uniswapContracts.v4.poolManager,
    positionManager: uniswapContracts.v4.positionManager,
    quoter: uniswapContracts.v4.quoter,
    stateView: uniswapContracts.v4.stateView,
    universalRouter: uniswapContracts.utility.universalRouter,
    permit2: uniswapContracts.utility.permit2,
    weth: WETH_ADDRESS(chainId) as Address,
  };
}

/**
 * Main class for interacting with Uniswap v4 contracts.
 * Provides a flexible and scalable way to interact with different chains
 * and contracts without requiring multiple instances.
 */
export class UniswapSDK {
  private instance: UniswapSDKInstance;

  private constructor(
    client: PublicClient,
    chainId: number,
    contracts: V4Contracts,
    defaultDeadline: number,
    defaultSlippageTolerance: number,
  ) {
    this.instance = {
      client,
      chainId,
      contracts,
      defaultDeadline,
      defaultSlippageTolerance,
    };
  }

  /**
   * Creates a SDK instance for a specific chain.
   *
   * @param client - Viem public client for the target chain
   * @param chainId - Chain ID for the target network. This may intentionally differ from `client.chain?.id`
   * when using a forked RPC client while still targeting the original chain's contract addresses.
   * If `contracts` are provided, hookmate contract resolution is skipped.
   * @param options - Optional configuration: contracts, defaultDeadline, defaultSlippageTolerance
   */
  public static create(client: PublicClient, chainId: number, options: UniswapSDKOptions = {}): UniswapSDK {
    if (!Number.isInteger(chainId) || chainId <= 0) {
      throw new Error(`Invalid chainId: ${chainId}. Must be a positive integer.`);
    }

    const {
      contracts,
      defaultDeadline = 10 * 60, // 10 minutes
      defaultSlippageTolerance = 50, // 0.5%
    } = options;

    if (!Number.isInteger(defaultDeadline) || defaultDeadline <= 0) {
      throw new Error(`Invalid defaultDeadline: ${defaultDeadline}. Must be a positive integer number of seconds.`);
    }

    assertBasisPoints(defaultSlippageTolerance, "defaultSlippageTolerance");

    const resolvedContracts = contracts ?? resolveHookmateContracts(chainId);

    return new UniswapSDK(client, chainId, resolvedContracts, defaultDeadline, defaultSlippageTolerance);
  }

  /**
   * Returns the default deadline offset in seconds.
   */
  public get defaultDeadline(): number {
    return this.instance.defaultDeadline;
  }

  /**
   * Returns the default slippage tolerance in basis points.
   */
  public get defaultSlippageTolerance(): number {
    return this.instance.defaultSlippageTolerance;
  }

  /**
   * Returns the address of a specific contract.
   * @param name @type {keyof V4Contracts}
   * @returns The address of the specified contract.
   * @throws Will throw an error if the contract address is not found.
   */
  public getContractAddress(name: keyof V4Contracts): Address {
    const address = this.instance.contracts[name];
    if (!address) {
      throw new Error(`Contract address for ${name} not found.`);
    }
    return address;
  }

  /**
   * Creates a Uniswap v4 Pool instance by fetching real-time pool state from the blockchain.
   *
   * This method uses multicall to efficiently fetch pool data from the v4 StateView contract,
   * calling getSlot0() and getLiquidity() in a single transaction. It then uses the Uniswap v4 SDK's
   * Pool constructor with the live data to create a fully initialized pool instance.
   *
   * @param poolKey - v4 pool key: currency0, currency1, fee, tickSpacing, hooks
   * @returns Promise<Pool> - A fully initialized Pool instance with current market state
   * @throws Error if pool data cannot be fetched or pool doesn't exist
   */
  public async getPool(poolKey: PoolKey): Promise<Pool> {
    return getPool(poolKey, this.instance);
  }

  /**
   * Fetches ERC20 token metadata and creates Currency instances using Uniswap SDK-Core.
   *
   * This method uses multicall to efficiently fetch symbol(), name(), and decimals() from multiple
   * ERC20 tokens in a single transaction. For native currency (ETH), it creates an Ether instance
   * using the chain ID. For ERC20 tokens, it creates Token instances with the fetched metadata.
   *
   * @param args @type {GetTokensArgs} - Array of token addresses to fetch
   * @returns Promise - Currency instances (Token or Ether) in the same order as the input addresses
   * @throws Error if token data cannot be fetched from the blockchain
   */
  public async getTokens<const TAddresses extends readonly [Address, ...Address[]]>(args: {
    addresses: TAddresses;
  }): Promise<GetTokensResult<TAddresses>> {
    return getTokens(args, this.instance);
  }

  /**
   * Simulates a token swap using the v4 Quoter contract for exact-in or exact-out quotes.
   *
   * This method uses client.simulateContract() to call the appropriate v4 Quoter entrypoint
   * without executing a transaction. It supports SwapQuoteParams in both exact-input and
   * exact-output modes and returns quote amounts together with fetch metadata for route-based swaps.
   *
   * @param args - Swap parameters including the route and either an exact input or exact output amount
   * @returns Promise<QuoteResponse> - Quote data including amountOut, amountIn, meta, and the fetch timestamp
   * @throws Error if quote simulation fails or the contract call reverts
   */
  public async getQuote(args: SwapQuoteParams): Promise<QuoteResponse> {
    return getQuote(args, this.instance);
  }

  /**
   * Fetches tick information for a given pool key and tick from v4 StateView.
   *
   * This method uses client.readContract() to call V4StateView.getTickInfo() and retrieve
   * tick data including liquidity and fee growth information. It first creates Token instances
   * from the pool key currencies, computes the PoolId, and then reads the tick info from the
   * blockchain.
   *
   * @param args - Tick query parameters including pool key and tick index
   * @returns Promise<TickInfoResponse> - Tick information including liquidity and fee growth data
   * @throws Error if tick data cannot be fetched or contract call reverts
   */
  public async getTickInfo(args: GetTickInfoArgs): Promise<TickInfoResponse> {
    return getTickInfo(args, this.instance);
  }

  /**
   * Retrieves a complete Uniswap v4 position instance with pool and token information.
   *
   * This method fetches position details and builds a fully initialized Position instance
   * using the Uniswap v4 SDK. It includes the pool state, token metadata, position
   * liquidity data, and current pool tick, providing a comprehensive view of the position.
   *
   * @param tokenId - The NFT token ID of the position
   * @returns Promise<GetPositionResponse> - Complete position data including position instance, pool, tokens, pool ID, and current tick
   * @throws Error if position data cannot be fetched, position doesn't exist, or liquidity is 0
   */
  public async getPosition(tokenId: string): Promise<GetPositionResponse> {
    return getPosition(tokenId, this.instance);
  }

  /**
   * Retrieves basic position information without SDK instances.
   *
   * This method fetches raw position data from the blockchain and returns it without creating
   * SDK instances. It's more efficient when you only need position metadata (tick range, liquidity,
   * pool key) without requiring Position or Pool objects. Also fetches pool state (slot0 and
   * liquidity) to avoid redundant calls when building full position instances.
   *
   * Use this method when:
   * - Displaying position information in a UI
   * - Checking if a position exists
   * - Getting position metadata without SDK operations
   *
   * Use `getPosition()` instead when you need SDK instances for swaps, calculations, or other operations.
   *
   * @param tokenId - The NFT token ID of the position
   * @returns Promise<GetPositionInfoResponse> - Basic position information with pool state
   * @throws Error if position data cannot be fetched or position doesn't exist
   */
  public async getPositionInfo(tokenId: string): Promise<GetPositionInfoResponse> {
    return getPositionInfo(tokenId, this.instance);
  }

  /**
   * Calculates uncollected (accrued but not yet collected) fees for a given position NFT.
   *
   * This method uses StateView.getPositionInfo to get the position's last fee growth snapshot,
   * and StateView.getFeeGrowthInside to get the current fee growth inside the tick range.
   * The difference, multiplied by the position's liquidity, gives the uncollected fees.
   *
   * @param tokenId - The NFT token ID of the position
   * @returns Promise<GetUncollectedFeesResponse> - Uncollected fee amounts for both tokens
   * @throws Error if position data cannot be fetched
   */
  public async getUncollectedFees(tokenId: string): Promise<GetUncollectedFeesResponse> {
    return getUncollectedFees(tokenId, this.instance);
  }

  /**
   * Retrieves a complete position and its current uncollected fees from one shared
   * position snapshot.
   *
   * @param tokenId - The NFT token ID of the position
   * @returns Promise<GetPositionWithFeesResponse> - Position data with uncollected fees
   * @throws Error if position data cannot be fetched or position has no liquidity
   */
  public async getPositionWithFees(tokenId: string): Promise<GetPositionWithFeesResponse> {
    return getPositionWithFees(tokenId, this.instance);
  }

  /**
   * Generates Universal Router calldata for executing token swaps using Uniswap v4.
   *
   * This method uses the V4Planner from the Uniswap v4 SDK to build swap actions and parameters.
   * It creates SWAP_EXACT_IN actions with settle and take operations, and optionally
   * includes Permit2 signatures for token approvals. Fetches the current block timestamp to
   * compute the transaction deadline.
   *
   * @param args @type {BuildSwapCallDataArgs} - Swap configuration including pool, amounts, and recipient
   * @returns Promise<BuildSwapCallDataResult> - Calldata and value for the swap transaction
   * @throws Error if swap parameters are invalid or calldata generation fails
   */
  public async buildSwapCallData(args: BuildSwapCallDataArgs): Promise<BuildSwapCallDataResult> {
    return buildSwapCallData(args, this.instance);
  }

  /**
   * Creates Position instances and generates V4PositionManager calldata for adding liquidity.
   *
   * This method uses Uniswap V3 SDK's Position.fromAmounts/fromAmount0/fromAmount1 to create positions,
   * and V4PositionManager.addCallParameters to generate the calldata. Pass `recipient` to mint a new
   * position (handles both existing pools and new pool creation), or `tokenId` to increase liquidity
   * on an existing position. Supports Permit2 batch approvals and native currency handling.
   *
   * @param args @type {BuildAddLiquidityArgs} - Liquidity parameters including amounts, tick range, and slippage
   * @returns Promise<BuildAddLiquidityCallDataResult> - Calldata and value for the mint transaction
   * @throws Error if position creation fails or invalid parameters are provided
   */
  public async buildAddLiquidityCallData(args: BuildAddLiquidityArgs): Promise<BuildAddLiquidityCallDataResult> {
    return buildAddLiquidityCallData(args, this.instance);
  }

  /**
   * Fetches position data and generates V4PositionManager calldata for removing liquidity.
   *
   * This method fetches the position from the blockchain via `getPosition()`, then uses
   * V4PositionManager.removeCallParameters to create burn calldata for reducing or completely
   * removing liquidity from a position. If no deadline is provided, it fetches the current
   * block timestamp to compute one.
   *
   * @param args @type {BuildRemoveLiquidityCallDataArgs} - Parameters for liquidity removal
   * @returns Promise<BuildCallDataResult> - Calldata and value for the burn transaction
   * @throws Error if position data cannot be fetched or removal parameters are incorrect
   */
  public async buildRemoveLiquidityCallData(args: BuildRemoveLiquidityCallDataArgs): Promise<BuildCallDataResult> {
    return buildRemoveLiquidityCallData(args, this.instance);
  }

  /**
   * Fetches position data and generates V4PositionManager calldata for collecting fees.
   *
   * This method fetches the position from the blockchain via `getPosition()`, then uses
   * V4PositionManager.collectCallParameters to create calldata for collecting fees earned
   * by a liquidity position. It handles both currency0 and currency1 fee collection with
   * proper recipient addressing. If no deadline is provided, it fetches the current block
   * timestamp to compute one.
   *
   * @param args @type {BuildCollectFeesCallDataArgs} - Fee collection parameters
   * @returns Promise<BuildCallDataResult> - Calldata and value for the collect transaction
   * @throws Error if position data cannot be fetched or collection parameters are incorrect
   */
  public async buildCollectFeesCallData(args: BuildCollectFeesCallDataArgs): Promise<BuildCallDataResult> {
    return buildCollectFeesCallData(args, this.instance);
  }

  /**
   * Prepares Permit2 batch approval data for multiple tokens using the Permit2 SDK.
   *
   * This method uses multicall to efficiently fetch allowance() data from the Permit2 contract
   * for multiple tokens in a single transaction. It creates batch permit structures that allow
   * the Universal Router to spend multiple tokens. Typically used for adding liquidity where
   * multiple token approvals are needed. Use the returned toSign.values for signing.
   *
   * @param args @type {PreparePermit2BatchDataArgs} - Batch permit parameters for multiple tokens
   * @returns Promise<PreparePermit2BatchDataResult> - Structured permit data ready for signing
   * @throws Error if permit data generation fails or parameters are invalid
   */
  public async preparePermit2BatchData(args: PreparePermit2BatchDataArgs): Promise<PreparePermit2BatchDataResult> {
    return preparePermit2BatchData(args, this.instance);
  }
}
