"use client";

import { useCallback } from "react";

import type { Address, Hex } from "viem";

import { useQueryClient } from "@tanstack/react-query";

import type { UseMutationHookOptions } from "@/types/hooks";

import { useTransaction, type UseTransactionReturn } from "@/hooks/primitives/useTransaction";
import { type UsePositionParams } from "@/hooks/usePosition";
import { useUniswapSDK } from "@/hooks/useUniswapSDK";
import { assertSdkInitialized } from "@/utils/assertions";
import { positionKeys } from "@/utils/queryKeys";

/**
 * Arguments for collecting fees from a position.
 */
export interface CollectFeesArgs {
  /** Address to receive the collected fees */
  recipient: Address;
  /** Deadline duration in seconds from current block timestamp (optional) */
  deadlineDuration?: number;
}

/**
 * Options for the usePositionCollectFees hook.
 */
export interface UsePositionCollectFeesOptions extends UseMutationHookOptions {}

/**
 * Return type for the usePositionCollectFees hook.
 */
export interface UsePositionCollectFeesReturn {
  /** Build calldata and send the collect fees transaction. Returns tx hash. */
  execute: (args: CollectFeesArgs) => Promise<Hex>;
  /** Full transaction lifecycle state */
  transaction: UseTransactionReturn;
}

/**
 * Hook to collect uncollected fees from a Uniswap v4 position.
 *
 * Automatically invalidates cached position data when the transaction confirms.
 *
 * @param params - Operation parameters: tokenId
 * @param options - Configuration options
 * @returns Execute function and transaction lifecycle state
 *
 * @example
 * ```tsx
 * const collectFees = usePositionCollectFees({ tokenId });
 *
 * await collectFees.execute({ recipient: address });
 * // collectFees.transaction.status === "confirming"
 * ```
 */
export function usePositionCollectFees(
  params: UsePositionParams,
  options: UsePositionCollectFeesOptions = {},
): UsePositionCollectFeesReturn {
  const { tokenId } = params;
  const { chainId: overrideChainId, onSuccess } = options;

  const { sdk, chainId } = useUniswapSDK({ chainId: overrideChainId });
  const queryClient = useQueryClient();

  const transaction = useTransaction({ chainId });

  const execute = useCallback(
    async (args: CollectFeesArgs): Promise<Hex> => {
      assertSdkInitialized(sdk);

      const positionManager = sdk.getContractAddress("positionManager");
      const { calldata, value } = await sdk.buildCollectFeesCallData({
        tokenId,
        recipient: args.recipient,
        deadlineDuration: args.deadlineDuration,
      });

      const { hash } = await transaction.sendTransactionAndConfirm({
        to: positionManager,
        data: calldata,
        value: BigInt(value),
      });

      await queryClient.invalidateQueries({ queryKey: positionKeys.detail(tokenId, chainId) });
      onSuccess?.();

      return hash;
    },
    [sdk, tokenId, transaction, queryClient, chainId, onSuccess],
  );

  return { execute, transaction };
}
