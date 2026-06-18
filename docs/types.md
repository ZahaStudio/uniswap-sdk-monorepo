# Types Reference

Core runtime types come from `@zahastudio/uniswap-sdk`. React hook-specific types come from `@zahastudio/uniswap-sdk-react`.

## Core SDK Types

### `V4Contracts`

```ts
interface V4Contracts {
  poolManager: Address; // Uniswap v4 PoolManager contract
  positionManager: Address; // Uniswap v4 PositionManager (NFT positions)
  quoter: Address; // Uniswap v4 Quoter (swap simulation)
  stateView: Address; // Uniswap v4 StateView (pool state queries)
  universalRouter: Address; // Universal Router (swap execution)
  permit2: Address; // Permit2 contract
  weth: Address; // Wrapped native token (WETH, WMATIC, etc.)
}
```

### `UniswapSDKOptions`

```ts
interface UniswapSDKOptions {
  contracts?: V4Contracts; // Override contract addresses
  defaultDeadline?: number; // Positive integer seconds (default: 600)
  defaultSlippageTolerance?: number; // BPS (default: 50 = 0.5%)
}
```

### EIP-5792 Batch Types

```ts
import type { Call, Capabilities } from "viem";

type WalletCapabilities = Capabilities;

type WalletBatchCall = Pick<Call, "to" | "data" | "value">;
```

---

## Pool & Token Types

### `PoolKey` (from `@uniswap/v4-sdk`)

```ts
interface PoolKey {
  currency0: string; // Lower address
  currency1: string; // Higher address
  fee: number; // Fee tier (e.g., 500, 3000, 10000)
  tickSpacing: number; // Tick spacing (e.g., 10, 60, 200)
  hooks: string; // Hook contract address (zero address if none)
}
```

### `Pool` (from `@uniswap/v4-sdk`)

Represents a fully initialized Uniswap v4 pool with current on-chain state. Key properties:

- `pool.sqrtRatioX96` — current price as Q64.96
- `pool.liquidity` — active liquidity
- `pool.tickCurrent` — current tick
- `pool.token0Price` / `pool.token1Price` — human-readable prices
- `pool.poolKey` — the pool key struct
- `pool.currency0` / `pool.currency1` — Currency instances
- `pool.tickSpacing` — tick spacing

### `Currency` (from `@uniswap/sdk-core`)

Base type for tokens. Can be `Token` (ERC-20) or `Ether` (native).

- `currency.symbol` — e.g., "WETH"
- `currency.name` — e.g., "Wrapped Ether"
- `currency.decimals` — e.g., 18
- `currency.isNative` — true for ETH
- `currency.address` — contract address (only for Token)
- `currency.chainId` — chain ID

### `Position` (from `@uniswap/v4-sdk`)

Represents a liquidity position. Key properties:

- `position.liquidity` — position liquidity
- `position.tickLower` / `position.tickUpper` — tick range
- `position.amount0` / `position.amount1` — token amounts as CurrencyAmount
- `position.pool` — the Pool instance

---

## Quote Types

### `SwapRouteHop`

```ts
interface SwapRouteHop {
  poolKey: PoolKey;
  hookData?: Hex; // arbitrary per-hop bytes for custom hooks, defaults to "0x"
}
```

### `SwapRoute`

```ts
type SwapRoute = readonly [SwapRouteHop, ...SwapRouteHop[]];
```

### `SwapRouteWithPools`

```ts
type SwapRouteWithPools = readonly [{ pool: Pool; hookData?: Hex }, ...{ pool: Pool; hookData?: Hex }[]];
```

### `SwapQuoteParams`

```ts
type SwapQuoteParams =
  | {
      route: SwapRoute;
      exactInput: {
        currency: Address;
        amount: bigint | string;
      };
      useNativeToken?: boolean;
    }
  | {
      route: SwapRoute;
      exactOutput: {
        currency: Address;
        amount: bigint | string;
      };
      useNativeToken?: boolean;
    };
```

### `QuoteResponse`

```ts
interface QuoteResponse {
  amountIn: bigint; // Estimated or requested input amount
  amountOut: bigint; // Estimated output amount
  timestamp: number; // Unix timestamp (ms) when quote was fetched
  meta: {
    resolvedCurrencyIn: Address;
    resolvedCurrencyOut: Address;
  };
}
```

---

## Swap Types

### `BuildSwapCallDataArgs`

```ts
type BuildSwapCallDataArgs =
  | {
      route: SwapRouteWithPools;
      recipient: Address;
      exactInput: {
        currency: Address;
        amount: bigint;
      };
      minAmountOut: bigint;
      deadlineDuration?: number;
      permit2Signature?: BatchPermitOptions;
      useNativeToken?: boolean;
    }
  | {
      route: SwapRouteWithPools;
      recipient: Address;
      exactOutput: {
        currency: Address;
        amount: bigint;
      };
      maxAmountIn: bigint;
      deadlineDuration?: number;
      permit2Signature?: BatchPermitOptions;
      useNativeToken?: boolean;
    };
```

---

## Liquidity Types

### `BuildAddLiquidityArgs`

```ts
// Union: provide `recipient` to mint a new position, or `tokenId` to
// increase liquidity on an existing position (mutually exclusive).
type BuildAddLiquidityArgs = {
  pool: Pool; // Uniswap v4 SDK Pool instance
  amount0?: bigint; // Token0 amount (smallest unit)
  amount1?: bigint; // Token1 amount (smallest unit)
  tickLower?: number; // Default: nearest usable full-range lower tick
  tickUpper?: number; // Default: nearest usable full-range upper tick
  slippageTolerance?: number; // BPS (default: SDK default)
  deadlineDuration?: number; // Seconds from now
  permit2BatchSignature?: BatchPermitOptions; // Permit2 batch signature
} & ({ recipient: Address } | { tokenId: string });
```

### `BuildCallDataResult`

`calldata` is viem `Hex`-typed encoded transaction data returned by the SDK.

```ts
interface BuildCallDataResult {
  calldata: Hex; // Encoded calldata returned by the SDK
  value: string; // Native currency to send (stringified bigint)
}
```

### `BuildRemoveLiquidityCallDataArgs`

```ts
interface BuildRemoveLiquidityCallDataArgs {
  liquidityPercentage: number; // BPS (10000 = 100%)
  tokenId: string; // Position NFT ID
  slippageTolerance?: number; // BPS (default: SDK default)
  deadlineDuration?: number; // Seconds from now
}
```

### `BuildCollectFeesCallDataArgs`

```ts
interface BuildCollectFeesCallDataArgs {
  tokenId: string; // Position NFT ID
  recipient: Address; // Fee recipient
  deadlineDuration?: number; // Seconds from now
}
```

---

## Position Types

### `GetPositionResponse`

```ts
interface GetPositionResponse {
  position: Position; // Uniswap v4 SDK Position instance
  pool: Pool; // Uniswap v4 SDK Pool with current state
  currency0: Currency; // First token
  currency1: Currency; // Second token
  poolId: `0x${string}`; // Pool identifier
  tokenId: string; // Position NFT ID
  currentTick: number; // Current pool tick
}
```

### `GetPositionInfoResponse`

Lightweight position metadata (no SDK instances). Fields include:

- `tokenId` — position NFT ID
- `poolKey` — the pool key
- `currency0` / `currency1` — resolved Currency instances for the pool pair
- `liquidity` — position liquidity (bigint)
- `tickLower` / `tickUpper` — tick range
- `currentTick` — current pool tick
- `slot0` — current pool slot0 data
- `poolLiquidity` — current pool liquidity
- `poolId` — computed pool identifier

### `GetUncollectedFeesResponse`

```ts
interface GetUncollectedFeesResponse {
  amount0: bigint; // Uncollected fees in token0
  amount1: bigint; // Uncollected fees in token1
}
```

---

## Permit2 Types

### `PreparePermit2BatchDataArgs`

```ts
interface PreparePermit2BatchDataArgs {
  tokens: Address[]; // Token addresses to permit
  spender: Address; // Contract that will spend
  owner: Address; // User's wallet
  deadlineDuration?: number; // Seconds from now
}
```

### `PreparePermit2BatchDataResult`

```ts
interface PreparePermit2BatchDataResult {
  owner: Address;
  permitBatch: PermitBatch;
  toSign: {
    domain: { name; version; chainId; verifyingContract };
    types: PermitBatchData["types"];
    values: PermitBatch;
    primaryType: "PermitBatch";
    message: PermitBatch; // Use with wagmi signTypedData
  };
  buildPermit2BatchDataWithSignature: (signature: string | Hex) => BatchPermitOptions;
}
```

### Signing Permit2

**With viem:**

```ts
const sig = await walletClient.signTypedData({
  domain: result.toSign.domain,
  types: result.toSign.types,
  primaryType: result.toSign.primaryType,
  message: result.toSign.message,
});
```

**With ethers:**

```ts
const sig = await signer.signTypedData(result.toSign.domain, result.toSign.types, result.toSign.values);
```

---

## React-Specific Types

### `UseHookOptions`

```ts
interface UseHookOptions {
  chainId?: number; // Override chain (default: connected)
  enabled?: boolean; // Enable query (default: true)
  refetchInterval?: number | false; // Polling ms (recommend: 12000)
}
```

### `UseMutationHookOptions`

```ts
interface UseMutationHookOptions {
  chainId?: number;
  onSuccess?: () => void; // Fires on tx confirmation
}
```

### `UseSwapParams`

```ts
type UseSwapParams =
  | {
      route: SwapRoute;
      exactInput: {
        currency: Address;
        amount: bigint;
      };
      recipient?: Address;
      slippageBps?: number;
      useNativeToken?: boolean;
    }
  | {
      route: SwapRoute;
      exactOutput: {
        currency: Address;
        amount: bigint;
      };
      recipient?: Address;
      slippageBps?: number;
      useNativeToken?: boolean;
    };
```

### `UsePoolStateData`

```ts
interface UsePoolStateData {
  pool: Pool;
}
```

### `UsePositionData`

```ts
interface UsePositionData extends GetPositionResponse {
  periphery: {
    uncollectedFees: GetUncollectedFeesResponse;
  };
}
```

### `UseCreatePositionParams`

```ts
interface UseCreatePositionParams {
  poolKey: PoolKey;
  amount0?: bigint;
  amount1?: bigint;
  tickLower?: number;
  tickUpper?: number;
}
```

### `CreatePositionArgs` (passed to `executeAll`)

```ts
interface CreatePositionArgs {
  recipient: Address;
  slippageTolerance?: number; // BPS
  deadlineDuration?: number; // Seconds
}
```

### Step Types

```ts
type SwapStep = "quote" | "approval" | "permit2" | "swap" | "completed";
type AddLiquidityStep = "approval0" | "approval1" | "permit2" | "execute" | "completed";
```

### `QuoteData` (extends QuoteResponse)

```ts
type QuoteData = (QuoteResponse & { minAmountOut: bigint }) | (QuoteResponse & { maxAmountIn: bigint });
```

### `CalculatedPosition`

```ts
interface CalculatedPosition {
  amount0: bigint; // Raw token0 amount
  amount1: bigint; // Raw token1 amount
  formattedAmount0: string; // Human-readable token0
  formattedAmount1: string; // Human-readable token1
}
```

### `UseTransactionReturn`

```ts
interface UseTransactionReturn {
  txHash: Hex | undefined;
  receipt: TransactionReceipt | undefined;
  batchId: string | undefined;
  callsStatus: GetCallsStatusReturnType | undefined;
  status: "idle" | "pending" | "confirming" | "confirmed" | "error";
  isAtomicBatchSupported: boolean;
  error: Error | undefined;
  sendTransaction: (params: { to: Address; data: Hex; value?: bigint }) => Promise<Hex>;
  sendTransactionAndConfirm: (params: { to: Address; data: Hex; value?: bigint }) => Promise<{
    hash: Hex;
    receipt: TransactionReceipt;
  }>;
  sendBatchTransaction: (params: {
    calls: readonly WalletBatchCall[];
    capabilities?: WalletCapabilities;
    id?: string;
  }) => Promise<SendBatchTransactionResult>;
  sendBatchTransactionAndConfirm: (params: {
    calls: readonly WalletBatchCall[];
    capabilities?: WalletCapabilities;
    id?: string;
    timeout?: number;
    pollingInterval?: number;
  }) => Promise<SendBatchTransactionAndConfirmResult>;
  reset: () => void;
}
```
