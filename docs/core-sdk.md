# Core SDK Reference — `@zahastudio/uniswap-sdk`

## Installation

```bash
pnpm add @zahastudio/uniswap-sdk viem
```

Peer dependency: `viem >= 2.0.0`

## Creating an Instance

```ts
import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { UniswapSDK } from "@zahastudio/uniswap-sdk";

const client = createPublicClient({ chain: mainnet, transport: http() });
const sdk = UniswapSDK.create(client, 1); // chainId = 1
```

### `UniswapSDK.create(client, chainId, options?)`

| Parameter | Type                | Required | Description                               |
| --------- | ------------------- | -------- | ----------------------------------------- |
| `client`  | `PublicClient`      | Yes      | A viem public client for the target chain |
| `chainId` | `number`            | Yes      | Chain ID (must be positive integer)       |
| `options` | `UniswapSDKOptions` | No       | See below                                 |

#### `UniswapSDKOptions`

| Field                      | Type          | Default                    | Description                        |
| -------------------------- | ------------- | -------------------------- | ---------------------------------- |
| `contracts`                | `V4Contracts` | Auto-resolved via hookmate | Override contract addresses        |
| `defaultDeadline`          | `number`      | `600` (10 minutes)         | Default deadline offset in seconds |
| `defaultSlippageTolerance` | `number`      | `50` (0.5%)                | Default slippage in basis points   |

#### `V4Contracts`

```ts
interface V4Contracts {
  poolManager: Address;
  positionManager: Address;
  quoter: Address;
  stateView: Address;
  universalRouter: Address;
  permit2: Address;
  weth: Address; // Wrapped native token (WETH, WMATIC, etc.)
}
```

---

## Read Methods (RPC calls)

### `sdk.getTokens(args)`

Fetches ERC-20 token metadata via multicall. Caches results. Returns native `Ether` for `0x0000000000000000000000000000000000000000`.

```ts
const tokens = await sdk.getTokens({
  addresses: [
    "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
  ],
});
// Returns: Currency[] (Token or Ether instances from @uniswap/sdk-core)
```

**Args:** `{ addresses: [Address, ...Address[]] }` — at least one address required.

**Returns:** `Promise<Currency[]>` — ordered same as input addresses.

---

### `sdk.getPool(poolKey)`

Fetches real-time pool state (slot0 + liquidity) via multicall from Uniswap v4 StateView.

```ts
const pool = await sdk.getPool({
  currency0: "0x...",
  currency1: "0x...",
  fee: 3000,
  tickSpacing: 60,
  hooks: "0x0000000000000000000000000000000000000000",
});
// Returns: Pool (from @uniswap/v4-sdk)
```

**Args:** `PoolKey` — `{ currency0, currency1, fee, tickSpacing, hooks }`

**Returns:** `Promise<Pool>` — fully initialized Uniswap v4 SDK Pool instance.

---

### `sdk.getQuote(args)`

Simulates a swap via Uniswap v4 Quoter contract. No transaction is sent.

```ts
const route = [
  {
    poolKey: {
      currency0: "0x...",
      currency1: "0x...",
      fee: 3000,
      tickSpacing: 60,
      hooks: "0x0000000000000000000000000000000000000000", // replace with the hook contract address for hooked pools
    },
    hookData: "0x1234", // optional per-hop bytes for custom hooks; defaults to "0x"
  },
];

const exactInQuote = await sdk.getQuote({
  route,
  exactInput: {
    currency: "0x...",
    amount: 1000000000000000000n, // bigint or string
  },
});

const exactOutQuote = await sdk.getQuote({
  route,
  exactOutput: {
    currency: "0x...",
    amount: 950000000000000000n,
  },
});
// Returns: { amountIn, amountOut, timestamp, meta }
```

**Args:** `SwapQuoteParams`

| Field            | Type                   | Required  | Description                                                        |
| ---------------- | ---------------------- | --------- | ------------------------------------------------------------------ |
| `route`          | `SwapRoute`            | Yes       | Ordered swap route; each hop can include optional `hookData` bytes |
| `exactInput`     | `{ currency, amount }` | Exact in  | Exact input currency and amount                                    |
| `exactOutput`    | `{ currency, amount }` | Exact out | Exact output currency and amount                                   |
| `useNativeToken` | `boolean`              | No        | Resolve WETH route edges as the native token in `meta`             |

**Returns:** `Promise<QuoteResponse>` — `{ amountIn, amountOut, timestamp, meta }`

For custom hooks, provide hook-specific bytes on each route hop via `hookData`. The SDK forwards those bytes unchanged to the Uniswap v4 quoter path and defaults omitted values to `"0x"`.

---

### `sdk.getPosition(tokenId)`

Fetches a complete position with initialized Pool and Position SDK instances.

```ts
const pos = await sdk.getPosition("12345");
// Returns: { position, pool, currency0, currency1, poolId, tokenId, currentTick }
```

**Returns:** `Promise<GetPositionResponse>`

| Field         | Type                        | Description                |
| ------------- | --------------------------- | -------------------------- |
| `position`    | `Position` (Uniswap v4 SDK) | Fully initialized position |
| `pool`        | `Pool` (Uniswap v4 SDK)     | Pool with current state    |
| `currency0`   | `Currency`                  | First token                |
| `currency1`   | `Currency`                  | Second token               |
| `poolId`      | `0x${string}`               | Pool identifier            |
| `tokenId`     | `string`                    | Position NFT ID            |
| `currentTick` | `number`                    | Current pool tick          |

**Throws** if position has zero liquidity.

---

### `sdk.getPositionInfo(tokenId)`

Lightweight position metadata without creating SDK instances. More efficient for display-only use cases.

```ts
const info = await sdk.getPositionInfo("12345");
// Returns lightweight position data: tokenId, poolKey, currency0/1, liquidity, tick range, currentTick, slot0, poolLiquidity, poolId
```

---

### `sdk.getUncollectedFees(tokenId)`

Calculates accrued but uncollected fees for a position.

```ts
const fees = await sdk.getUncollectedFees("12345");
// Returns: { amount0: bigint, amount1: bigint }
```

---

### `sdk.getTickInfo(args)`

Queries tick data from Uniswap v4 StateView.

```ts
const tick = await sdk.getTickInfo({ poolKey, tick: 0 });
```

---

## Build Methods (Calldata generation)

These methods generate encoded transaction calldata. They do NOT send transactions.

### `sdk.buildSwapCallData(args)`

Builds Universal Router calldata for a swap.

```ts
const { calldata: exactInCalldata, value: exactInValue } = await sdk.buildSwapCallData({
  route: [{ pool }], // Pool instance(s) from getPool
  exactInput: {
    currency: "0x...",
    amount: 1000000000000000000n,
  },
  minAmountOut: 950000000000000000n,
  recipient: "0xYourAddress",
  permit2Signature, // optional: from preparePermit2BatchData
  useNativeToken: false,
  deadlineDuration: 300, // optional: seconds
});
// Returns Universal Router calldata plus native value for the transaction.

const { calldata: exactOutCalldata, value: exactOutValue } = await sdk.buildSwapCallData({
  route: [{ pool }],
  exactOutput: {
    currency: "0x...",
    amount: 950000000000000000n,
  },
  maxAmountIn: 1010000000000000000n,
  recipient: "0xYourAddress",
});
```

**Args:** `BuildSwapCallDataArgs`

| Field              | Type                         | Required  | Description                                                   |
| ------------------ | ---------------------------- | --------- | ------------------------------------------------------------- |
| `route`            | `[{ pool, hookData? }, ...]` | Yes       | Ordered route; each hop can include optional `hookData` bytes |
| `exactInput`       | `{ currency, amount }`       | Exact in  | Input currency and exact amount                               |
| `exactOutput`      | `{ currency, amount }`       | Exact out | Output currency and exact amount                              |
| `minAmountOut`     | `bigint`                     | Exact in  | Min output after slippage                                     |
| `maxAmountIn`      | `bigint`                     | Exact out | Max input after slippage                                      |
| `recipient`        | `Address`                    | Yes       | Output token recipient                                        |
| `permit2Signature` | `BatchPermitOptions`         | No        | Permit2 batch signature                                       |
| `deadlineDuration` | `number`                     | No        | Seconds from now (default: SDK `defaultDeadline`)             |
| `useNativeToken`   | `boolean`                    | No        | Wrap/unwrap the native token for WETH route edges             |

**Returns:** `Promise<BuildSwapCallDataResult>` — `{ calldata: Hex; value: string }`, where `calldata` is encoded `execute()` calldata for Universal Router and `value` is the native currency value to attach.

When routing through a custom hook, pass the required per-hop `hookData` alongside each pool in `route`. The calldata builder preserves those bytes exactly in the encoded Uniswap v4 path.

---

### `sdk.buildAddLiquidityCallData(args)`

Builds PositionManager calldata for minting a new position (pass `recipient`) or increasing liquidity on an existing position (pass `tokenId`).

```ts
// Mint a new position
const { calldata, value } = await sdk.buildAddLiquidityCallData({
  pool,
  amount0: 100000000n, // token0 amount in smallest units
  amount1: 50000000000000000n, // token1 amount in smallest units
  recipient: "0xYourAddress",
  tickLower: -887220, // optional, defaults to full range
  tickUpper: 887220, // optional, defaults to full range
  slippageTolerance: 50, // optional, 0.5%
  permit2BatchSignature, // optional
});

// Increase liquidity on an existing position
const { calldata, value } = await sdk.buildAddLiquidityCallData({
  pool,
  amount0: 100000000n,
  tokenId: "12345", // existing position NFT
  tickLower: position.tickLower, // must match the existing position's range
  tickUpper: position.tickUpper,
});
```

**Args:** `BuildAddLiquidityArgs`

| Field                   | Type                 | Required      | Description                                                    |
| ----------------------- | -------------------- | ------------- | -------------------------------------------------------------- |
| `pool`                  | `Pool`               | Yes           | Uniswap v4 SDK Pool instance                                   |
| `amount0`               | `bigint`             | One required  | Amount of currency0 (smallest unit)                            |
| `amount1`               | `bigint`             | One required  | Amount of currency1 (smallest unit)                            |
| `recipient`             | `Address`            | Mint only     | Position NFT recipient (mutually exclusive with `tokenId`)     |
| `tokenId`               | `string`             | Increase only | Existing position NFT ID (mutually exclusive with `recipient`) |
| `tickLower`             | `number`             | No            | Lower tick (default: nearest usable full-range lower tick)     |
| `tickUpper`             | `number`             | No            | Upper tick (default: nearest usable full-range upper tick)     |
| `slippageTolerance`     | `number`             | No            | BPS (default: SDK default, 50)                                 |
| `deadlineDuration`      | `number`             | No            | Seconds from now                                               |
| `permit2BatchSignature` | `BatchPermitOptions` | No            | Permit2 batch signature                                        |

**Rules:**

- Exactly one of `recipient` (mint) or `tokenId` (increase) must be provided
- Existing pool with liquidity: only one of amount0/amount1 needed (other computed from price)
- New pool (zero liquidity, mint only): both amount0 AND amount1 required (used to set initial price)
- Increase: tick values must match the existing position's range; pool-creation logic is never triggered
- Tick values must be multiples of `pool.tickSpacing`
- `tickLower` must be < `tickUpper`

**Returns:** `Promise<{ calldata: Hex, value: string }>` — calldata for PositionManager, value is native currency to send (stringified bigint).

---

### `sdk.buildRemoveLiquidityCallData(args)`

Builds calldata to remove liquidity from a position. Fetches position data internally.

```ts
const { calldata, value } = await sdk.buildRemoveLiquidityCallData({
  tokenId: "12345",
  liquidityPercentage: 100_00, // 100% removal (in BPS)
  slippageTolerance: 50, // optional
});
```

**Args:** `BuildRemoveLiquidityCallDataArgs`

| Field                 | Type     | Required | Description                  |
| --------------------- | -------- | -------- | ---------------------------- |
| `tokenId`             | `string` | Yes      | Position NFT token ID        |
| `liquidityPercentage` | `number` | Yes      | BPS to remove (10000 = 100%) |
| `slippageTolerance`   | `number` | No       | BPS (default: SDK default)   |
| `deadlineDuration`    | `number` | No       | Seconds from now             |

**Returns:** `Promise<{ calldata: Hex, value: string }>`

---

### `sdk.buildCollectFeesCallData(args)`

Builds calldata to collect accrued fees from a position. Fetches position data internally.

```ts
const { calldata, value } = await sdk.buildCollectFeesCallData({
  tokenId: "12345",
  recipient: "0xYourAddress",
});
```

**Args:** `BuildCollectFeesCallDataArgs`

| Field              | Type      | Required | Description           |
| ------------------ | --------- | -------- | --------------------- |
| `tokenId`          | `string`  | Yes      | Position NFT token ID |
| `recipient`        | `Address` | Yes      | Fee recipient address |
| `deadlineDuration` | `number`  | No       | Seconds from now      |

**Returns:** `Promise<{ calldata: Hex, value: string }>`

This builder currently encodes fee collection with empty hook data (`"0x"`). Positions in custom hooked pools that require non-empty hook data for collection are not supported by this helper yet.

---

## Permit2

### `sdk.preparePermit2BatchData(args)`

Prepares Permit2 batch approval data for multiple tokens. Use this before building swap or liquidity calldata.

```ts
const permitData = await sdk.preparePermit2BatchData({
  tokens: [currency0Address, currency1Address],
  spender: positionManagerAddress,
  owner: userWalletAddress,
});

// Sign with viem wallet client:
const signature = await walletClient.signTypedData({
  domain: permitData.toSign.domain,
  types: permitData.toSign.types,
  primaryType: permitData.toSign.primaryType,
  message: permitData.toSign.message,
});

// Build the final permit object:
const permit2Signature = permitData.buildPermit2BatchDataWithSignature(signature);

// Pass to buildSwapCallData or buildAddLiquidityCallData
```

**Args:** `PreparePermit2BatchDataArgs`

| Field              | Type        | Required | Description                                       |
| ------------------ | ----------- | -------- | ------------------------------------------------- |
| `tokens`           | `Address[]` | Yes      | Token addresses to permit                         |
| `spender`          | `Address`   | Yes      | Contract that will spend tokens                   |
| `owner`            | `Address`   | Yes      | User's wallet address                             |
| `deadlineDuration` | `number`    | No       | Seconds from now (default: SDK `defaultDeadline`) |

---

## Helper Functions

### `calculateMinimumOutput(expectedOutput, slippageBps)`

```ts
import { calculateMinimumOutput } from "@zahastudio/uniswap-sdk";
const minOut = calculateMinimumOutput(1_000_000n, 50); // 995_000n (0.5% slippage)
```

### `calculateMaximumInput(expectedInput, slippageBps)`

Use this with exact-output quotes to derive `maxAmountIn` before calling `buildSwapCallData`.

```ts
import { calculateMaximumInput } from "@zahastudio/uniswap-sdk";
const maxIn = calculateMaximumInput(1_000_000n, 50); // 1_005_000n (0.5% slippage)
```

### `sortTokens(address0, address1)`

```ts
import { sortTokens } from "@zahastudio/uniswap-sdk";
const [currency0, currency1] = sortTokens(tokenA, tokenB);
```

### `percentFromBips(bps)`

```ts
import { percentFromBips } from "@zahastudio/uniswap-sdk";
const slippage = percentFromBips(50); // Percent instance representing 0.5%
```

### Additional utility exports

The package also exports lower-level helpers for advanced integrations and React bindings:

| Export                                                       | Purpose                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `calculateMaximumInput`                                      | Derive exact-output `maxAmountIn` from a quote and BPS slippage          |
| `DEFAULT_HOOKS`                                              | Zero-address hook value for pools without hooks                          |
| `BIPS_BASE` / `assertBasisPoints`                            | Basis-point constants and validation                                     |
| `resolveSwapRouteExactInput` / `resolveSwapRouteExactOutput` | Resolve Uniswap v4 route path structs from ordered pool keys             |
| `normalizeHookData`                                          | Default omitted per-hop hook data to `"0x"`                              |
| `getPoolKeyFromPoolId`                                       | Low-level helper that requires an internal `UniswapSDKInstance` argument |

Prefer the `UniswapSDK` class methods for application code unless you are composing lower-level SDK internals.

---

## Accessor Properties

| Property                       | Type     | Description                       |
| ------------------------------ | -------- | --------------------------------- |
| `sdk.defaultDeadline`          | `number` | Default deadline offset (seconds) |
| `sdk.defaultSlippageTolerance` | `number` | Default slippage (BPS)            |

### `sdk.getContractAddress(name)`

Returns the address of a specific Uniswap v4 contract.

```ts
const router = sdk.getContractAddress("universalRouter");
const pm = sdk.getContractAddress("positionManager");
// Valid names: poolManager, positionManager, quoter, stateView, universalRouter, permit2, weth
```
