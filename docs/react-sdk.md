# React SDK Reference — `@zahastudio/uniswap-sdk-react`

## Installation

```bash
pnpm add @zahastudio/uniswap-sdk-react @zahastudio/uniswap-sdk viem wagmi @tanstack/react-query
```

Peer dependencies: `react >= 18`, `viem >= 2`, `wagmi >= 2`, `@wagmi/core >= 2`, `@tanstack/react-query >= 5`

## Provider Setup

Render `WagmiProvider`, `QueryClientProvider`, and `UniswapSDKProvider` above any component that calls SDK hooks. A common setup is:

```tsx
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UniswapSDKProvider } from "@zahastudio/uniswap-sdk-react";

const queryClient = new QueryClient();

function App() {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <UniswapSDKProvider config={sdkConfig}>
          <YourApp />
        </UniswapSDKProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
```

The SDK provider owns SDK configuration and caching. The hooks also call wagmi and TanStack Query hooks, so hook consumers must be rendered within those providers.

### `UniswapSDKConfig`

| Field                      | Type                          | Default       | Description                                  |
| -------------------------- | ----------------------------- | ------------- | -------------------------------------------- |
| `contracts`                | `Record<number, V4Contracts>` | Auto-resolved | Custom contract addresses per chain ID       |
| `defaultDeadline`          | `number`                      | `600`         | Default deadline in positive integer seconds |
| `defaultSlippageTolerance` | `number`                      | `50`          | Default slippage in BPS                      |

---

## Common Hook Options

Most hooks accept an `options` parameter:

### `UseHookOptions`

| Field             | Type              | Default         | Description                                            |
| ----------------- | ----------------- | --------------- | ------------------------------------------------------ |
| `chainId`         | `number`          | Connected chain | Override chain ID                                      |
| `enabled`         | `boolean`         | `true`          | Enable/disable the query                               |
| `refetchInterval` | `number \| false` | `false`         | Polling interval in ms (recommend `12000` for 1 block) |

### `UseMutationHookOptions`

| Field       | Type         | Description                        |
| ----------- | ------------ | ---------------------------------- |
| `chainId`   | `number`     | Override chain ID                  |
| `onSuccess` | `() => void` | Callback when transaction confirms |

---

## Hooks

### `useUniswapSDK(options?)`

Access an SDK instance for a chain.

```tsx
const { sdk, chainId } = useUniswapSDK();
// Or for a specific chain:
const { sdk } = useUniswapSDK({ chainId: 42161 });
```

**Returns:** `UseUniswapSDKReturn`

| Field     | Type         | Description                   |
| --------- | ------------ | ----------------------------- |
| `sdk`     | `UniswapSDK` | The SDK instance              |
| `chainId` | `number`     | Effective chain ID being used |

SDK instances are cached by the nearest `UniswapSDKProvider` using only `chainId`. The first wagmi public client observed for a chain is used until provider config changes or the provider unmounts.
If `UniswapSDKProvider` is missing or wagmi cannot provide a public client for the chain, the hook throws instead of returning an uninitialized SDK.

---

### `useSwap(params, options?)`

Full swap lifecycle: quote → approve → permit2 sign → execute.

```tsx
const swap = useSwap(
  {
    route: [
      {
        poolKey: {
          currency0,
          currency1,
          fee: 3000,
          tickSpacing: 60,
          hooks: "0x0000000000000000000000000000000000000000",
        },
        hookData: "0x1234", // optional per-hop bytes for custom hooks; defaults to "0x"
      },
    ],
    exactInput: {
      currency: WETH,
      amount: parseEther("1"),
    },
    slippageBps: 50, // optional, default from SDK
    recipient: address, // optional, defaults to connected wallet
    useNativeToken: false, // optional, resolve WETH route edges as the native token
  },
  { refetchInterval: 12000 }, // optional
);

const exactOutSwap = useSwap({
  route,
  exactOutput: {
    currency: USDC,
    amount: 1_000_000n,
  },
});
```

**Params:** `UseSwapParams`

| Field            | Type                   | Required  | Description                                                   |
| ---------------- | ---------------------- | --------- | ------------------------------------------------------------- |
| `route`          | `SwapRoute`            | Yes       | Ordered route; each hop can include optional `hookData` bytes |
| `exactInput`     | `{ currency, amount }` | Exact in  | Input currency and exact amount                               |
| `exactOutput`    | `{ currency, amount }` | Exact out | Output currency and exact amount                              |
| `recipient`      | `Address`              | No        | Output recipient (default: connected wallet)                  |
| `slippageBps`    | `number`               | No        | Slippage in BPS (default: SDK default)                        |
| `useNativeToken` | `boolean`              | No        | Resolve WETH route edges as the native token                  |

**Returns:** `UseSwapReturn`

| Field            | Type                                                          | Description                                                                                |
| ---------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `steps.quote`    | `UseQueryResult<QuoteData>`                                   | Auto-fetching quote with `amountIn`, `amountOut`, `meta`, and mode-specific slippage field |
| `steps.approval` | `UseTokenApprovalReturn`                                      | ERC-20 → Permit2 approval                                                                  |
| `steps.permit2`  | `UsePermit2SignStep`                                          | Off-chain Permit2 signature                                                                |
| `steps.swap`     | `UseSwapExecuteStep`                                          | Swap transaction execution                                                                 |
| `meta`           | `SwapMeta`                                                    | Resolved input/output currencies after `useNativeToken`                                    |
| `currentStep`    | `"quote" \| "approval" \| "permit2" \| "swap" \| "completed"` | First incomplete step                                                                      |
| `executeAll`     | `() => Promise<Hex>`                                          | Run all remaining steps sequentially                                                       |
| `executeBatch`   | `() => Promise<SendBatchTransactionAndConfirmResult>`         | Run required onchain calls as one atomic EIP-5792 batch                                    |
| `reset`          | `() => void`                                                  | Reset mutation state (quote persists)                                                      |

When routing through a custom Uniswap v4 hook, supply the hook-specific bytes in `route[n].hookData`. `useSwap` preserves those bytes for both quote fetching and execution-time calldata building.

#### Usage Patterns

**One-click swap:**

```tsx
const txHash = await swap.executeAll();
```

**Atomic EIP-5792 batch:**

```tsx
const result = await swap.executeBatch();
console.log(result.id, result.status.status);
```

`executeBatch` batches required ERC-20 approvals to Permit2 before the Universal Router call. Permit2 signed permit data remains embedded in the Universal Router calldata. The hook checks wallet atomic capability first and does not submit calls if atomic batching is unsupported.

**Step-by-step control:**

```tsx
// 1. Wait for quote
const quote = swap.steps.quote.data;

// exact input -> quote.minAmountOut
// exact output -> quote.maxAmountIn

// 2. Approve if needed
if (swap.steps.approval.isRequired) {
  await swap.steps.approval.approve();
}

// 3. Sign permit2
await swap.steps.permit2.sign();

// 4. Execute swap
const txHash = await swap.steps.swap.execute();
```

**Render current step:**

```tsx
switch (swap.currentStep) {
  case "quote":
    return <Loading />;
  case "approval":
    return <ApproveButton onClick={swap.steps.approval.approve} />;
  case "permit2":
    return <SignButton onClick={swap.steps.permit2.sign} />;
  case "swap":
    return <SwapButton onClick={swap.steps.swap.execute} />;
  case "completed":
    return <Success />;
}
```

**Native ETH skips approval + permit2 steps automatically.**
In exact-output mode, approvals, Permit2, and tx value are all based on `quote.maxAmountIn`.

---

### `useCreatePosition(params, options?)`

Create a new liquidity position: fetch pool → compute amounts → approve → permit2 → mint.

```tsx
const create = useCreatePosition(
  {
    poolKey: { currency0, currency1, fee: 3000, tickSpacing: 60, hooks: ZERO_ADDRESS },
    amount0: parseUnits("1", 18), // existing pools: pass ONE amount, the other is computed
    // amount1: parseUnits("2000", 6), // OR pass this instead
    // new zero-liquidity pools: pass BOTH amount0 and amount1
    tickLower: -887220, // optional, defaults to full range
    tickUpper: 887220, // optional, defaults to full range
  },
  { onSuccess: () => refetchPositions() },
);
```

**Params:** `UseCreatePositionParams`

| Field       | Type      | Required      | Description                                                |
| ----------- | --------- | ------------- | ---------------------------------------------------------- |
| `poolKey`   | `PoolKey` | Yes           | Pool to add liquidity to                                   |
| `amount0`   | `bigint`  | Conditionally | Token0 amount; one side is enough for pools with liquidity |
| `amount1`   | `bigint`  | Conditionally | Token1 amount; zero-liquidity pools require both sides     |
| `tickLower` | `number`  | No            | Lower tick (default: full range)                           |
| `tickUpper` | `number`  | No            | Upper tick (default: full range)                           |

**Returns:** `UseCreatePositionReturn`

| Field                  | Type                                                                          | Description                                                                  |
| ---------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `pool`                 | `UseQueryResult<UsePoolStateData>`                                            | Pool query where `data.pool` is the current pool state                       |
| `position`             | `CalculatedPosition \| null`                                                  | Computed amounts: `{ amount0, amount1, formattedAmount0, formattedAmount1 }` |
| `tickRange`            | `{ tickLower, tickUpper } \| null`                                            | Resolved tick range                                                          |
| `steps.approvalToken0` | `UseTokenApprovalReturn`                                                      | ERC-20 approval for token0                                                   |
| `steps.approvalToken1` | `UseTokenApprovalReturn`                                                      | ERC-20 approval for token1                                                   |
| `steps.permit2`        | `UsePermit2SignStep`                                                          | Permit2 batch signature                                                      |
| `steps.execute`        | `{ transaction, execute, executeBatch }`                                      | Mint transaction and atomic batch execution                                  |
| `currentStep`          | `AddLiquidityStep`                                                            | First incomplete step                                                        |
| `executeAll`           | `(args: CreatePositionArgs) => Promise<Hex>`                                  | Run all steps                                                                |
| `executeBatch`         | `(args: CreatePositionArgs) => Promise<SendBatchTransactionAndConfirmResult>` | Run required onchain calls as one atomic EIP-5792 batch                      |
| `reset`                | `() => void`                                                                  | Reset mutation state                                                         |

#### Usage

```tsx
// Auto-computed complementary amount
const computedAmount1 = create.position?.formattedAmount1;

// One-click create
const txHash = await create.executeAll({
  recipient: address,
  slippageTolerance: 50, // optional
});

// Atomic EIP-5792 batch
const batch = await create.executeBatch({ recipient: address });
console.log(batch.id, batch.status.status);
```

One-sided input works for pools that already have liquidity. For a new pool with zero liquidity, provide both `amount0` and `amount1` so the initial price can be derived.

---

### `usePosition(params, options?)`

Fetch position data by NFT token ID.

```tsx
const { query } = usePosition({ tokenId: "12345" }, { chainId: 1 });
// query.data includes the full position plus periphery.uncollectedFees
```

**Returns:** `{ query }` where `query.data` is `UsePositionData`.

`UsePositionData` extends `GetPositionResponse` and adds:

```ts
{
  periphery: {
    uncollectedFees: {
      amount0: bigint;
      amount1: bigint;
    }
  }
}
```

---

### `usePoolState(params, options?)`

Fetch current pool state by pool key.

```tsx
const { query } = usePoolState({ poolKey }, { refetchInterval: 12000 });
const pool = query.data?.pool;
```

**Returns:** `{ query }` where `query.data?.pool` is the current `Pool` instance.

---

### `usePositionIncreaseLiquidity(params, options?)`

Add liquidity to an existing position.

```tsx
const increase = usePositionIncreaseLiquidity({ tokenId: "12345" }, { amount0: parseUnits("0.5", 18) });

await increase.executeAll({}); // optional: { slippageTolerance, deadlineDuration }
await increase.executeBatch({}); // atomic EIP-5792 batch when supported
```

Pass `amount0` and/or `amount1` in the second `options` argument. The liquidity is added to the existing position identified by `tokenId` — no new NFT is minted, so no recipient is needed. The returned value follows the same step pipeline shape as `useCreatePosition`, but without the `pool`, `position`, and `tickRange` helpers.

---

### `usePositionRemoveLiquidity(params, options?)`

Remove liquidity from a position.

```tsx
const remove = usePositionRemoveLiquidity({ tokenId: "12345" });

const hash = await remove.execute({ liquidityPercentage: 5000 }); // 50% in BPS
console.log(hash);
// Use remove.transaction.status / remove.transaction.receipt to track confirmation in UI.
```

**Returns:** `{ execute, transaction }`

---

### `usePositionCollectFees(params, options?)`

Collect accrued fees from a position.

```tsx
const collect = usePositionCollectFees({ tokenId: "12345" });
const hash = await collect.execute({ recipient: address });
console.log(hash);
// Use collect.transaction.status / collect.transaction.receipt to track confirmation in UI.
```

**Returns:** `{ execute, transaction }`

---

### Primitive Hooks

These are lower-level hooks used internally by the workflow hooks above. Use them for custom flows.

#### `useToken(params, options?)`

Fetch token metadata and balance.

```tsx
const { query } = useToken({ tokenAddress: "0x..." }, { enabled: true, chainId: 1 });
// query.data = { token: { symbol, name, decimals, address }, balance: { raw, formatted } | undefined }
```

#### `usePermit2(params, options?)`

Manage Permit2 approval + signature for one or more tokens.

```tsx
const permit2 = usePermit2(
  {
    tokens: [{ address: "0x...", amount: 1000000n }],
    spender: universalRouterAddress,
  },
  { enabled: true, chainId: 1 },
);

// Full flow: approve ERC-20 → Permit2, then sign
const signedPermit = await permit2.approveAndSign();

// Or individually:
await permit2.approvals[0].approve(); // ERC-20 approve + confirm
await permit2.permit2.sign(); // Off-chain sign
```

#### `useTokenApproval(params, options?)`

Single ERC-20 approval step.

```tsx
const approval = useTokenApproval({ token, spender, amount });
if (approval.isRequired) {
  await approval.approve(); // approve + confirm
}
```

#### `useTransaction()`

Transaction lifecycle management for single transactions and EIP-5792 atomic call batches.

```tsx
const tx = useTransaction();
const hash = await tx.sendTransaction({ to, data, value });
const { hash: confirmedHash, receipt } = await tx.sendTransactionAndConfirm({ to, data, value });
console.log(hash, confirmedHash, receipt.transactionHash);

const submitted = await tx.sendBatchTransaction({
  calls: [
    { to: token, data: approveCalldata, value: 0n },
    { to: universalRouter, data: swapCalldata, value: 0n },
  ],
});

const confirmed = await tx.sendBatchTransactionAndConfirm({
  calls: [
    { to: token, data: approveCalldata, value: 0n },
    { to: universalRouter, data: swapCalldata, value: 0n },
  ],
});
console.log(submitted.id, confirmed.id, confirmed.status.status);

// tx.status: "idle" | "pending" | "confirming" | "confirmed" | "error"
```

Batch methods check wallet `atomic` capability and send calls with `forceAtomic: true`. They fail before submission when atomic batching is not available.

---

## Step-Based Architecture

Workflow hooks with step orchestration (`useSwap`, `useCreatePosition`, `usePositionIncreaseLiquidity`) follow a consistent pattern:

1. **`steps`** — individual lifecycle steps with their own state and actions
2. **`currentStep`** — the first incomplete required step (for rendering UI)
3. **`executeAll()`** — chains all remaining steps sequentially
4. **`executeBatch()`** — batches required onchain calls through EIP-5792 when atomic capability is available
5. **`reset()`** — resets mutation state without clearing queries

This pattern enables sequential one-click UX (`executeAll`), atomic wallet batch UX (`executeBatch`), and granular step-by-step control.
