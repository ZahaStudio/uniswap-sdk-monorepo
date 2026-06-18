---
"@zahastudio/uniswap-sdk": minor
"@zahastudio/uniswap-sdk-react": minor
---

Fix three correctness bugs in the add-liquidity and swap calldata builders:

- **`buildAddLiquidityCallData` now supports increasing an existing position.** `BuildAddLiquidityArgs` is a union: pass `recipient` to mint a new position, or `tokenId` to increase liquidity on an existing one. Previously the builder always passed `recipient` to `V4PositionManager.addCallParameters`, which encodes `MINT_POSITION` — so `usePositionIncreaseLiquidity` minted a brand-new NFT instead of increasing the existing position. The hook now passes `tokenId`, and `IncreaseLiquidityArgs.recipient` has been removed (it was never meaningful for an increase).
- **`buildSwapCallData` no longer over-settles exact-output swaps funded with native ETH.** The settle action used an explicit `maxAmountIn` amount, which pays more than the swap's actual debt and makes `PoolManager.unlock` revert with `CurrencyNotSettled`. Exact-output swaps now settle the open delta (matching Uniswap's universal-router-sdk); the unused slippage buffer is returned to the recipient by the existing SWEEP/UNWRAP commands.
- **`getPool` now throws a descriptive error for uninitialized pools** (`sqrtPriceX96 == 0`) instead of failing with a cryptic `Pool` constructor invariant.
