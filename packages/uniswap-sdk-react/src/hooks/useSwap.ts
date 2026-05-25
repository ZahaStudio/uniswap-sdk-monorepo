"use client";

import { useCallback, useMemo } from "react";

import type { Address, Hex } from "viem";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  type BuildSwapCallDataArgs,
  type BuildSwapCallDataResult,
  calculateMaximumInput,
  calculateMinimumOutput,
  mapRoute,
  type Permit2BatchSignature,
  type QuoteResponse,
  resolveSwapIntent,
  type SwapIntent,
  type SwapMeta,
  type SwapMode,
  type SwapQuoteParams,
  type SwapRoute,
  type UniswapSDK,
  type WalletBatchCall,
} from "@zahastudio/uniswap-sdk";
import { zeroAddress } from "viem";
import { useAccount } from "wagmi";
import { hashFn } from "wagmi/query";

import type { UseTokenApprovalReturn } from "@/hooks/primitives/useTokenApproval";
import type { UseHookOptions } from "@/types/hooks";

import { usePermit2, type Permit2SignedResult, type UsePermit2SignStep } from "@/hooks/primitives/usePermit2";
import { useToken } from "@/hooks/primitives/useToken";
import { buildRequiredApprovalCall } from "@/hooks/primitives/useTokenApproval";
import {
  useTransaction,
  type SendBatchTransactionAndConfirmResult,
  type UseTransactionReturn,
} from "@/hooks/primitives/useTransaction";
import { useUniswapSDK } from "@/hooks/useUniswapSDK";
import { assertSdkInitialized, assertWalletConnected } from "@/utils/assertions";
import { swapKeys } from "@/utils/queryKeys";

const DEFAULT_SLIPPAGE_BPS = 50;

interface UseSwapCommonParams {
  route: SwapRoute;
  recipient?: Address;
  slippageBps?: number;
  useNativeToken?: boolean;
}

interface UseSwapExactInputParams extends UseSwapCommonParams {
  exactInput: {
    currency: Address;
    amount: bigint;
  };
  exactOutput?: never;
}

interface UseSwapExactOutputParams extends UseSwapCommonParams {
  exactOutput: {
    currency: Address;
    amount: bigint;
  };
  exactInput?: never;
}

export type UseSwapParams = UseSwapExactInputParams | UseSwapExactOutputParams;

export interface ExactInputQuoteData extends QuoteResponse {
  minAmountOut: bigint;
}

export interface ExactOutputQuoteData extends QuoteResponse {
  maxAmountIn: bigint;
}

export type QuoteData = ExactInputQuoteData | ExactOutputQuoteData;
type QuoteDataByMode<TMode extends SwapMode> = TMode extends "exactOutput" ? ExactOutputQuoteData : ExactInputQuoteData;

export interface UseSwapExecuteStep {
  transaction: UseTransactionReturn;
  execute: () => Promise<Hex>;
  executeBatch: () => Promise<SendBatchTransactionAndConfirmResult>;
}

export interface UseSwapSteps<TMode extends SwapMode = "exactInput"> {
  quote: UseQueryResult<QuoteDataByMode<TMode>, Error>;
  approval: UseTokenApprovalReturn;
  permit2: UsePermit2SignStep;
  swap: UseSwapExecuteStep;
}

export type SwapStep = "quote" | "approval" | "permit2" | "swap" | "completed";

export interface UseSwapReturn<TMode extends SwapMode = "exactInput"> {
  steps: UseSwapSteps<TMode>;
  meta: SwapMeta;
  currentStep: SwapStep;
  executeAll: () => Promise<Hex>;
  executeBatch: () => Promise<SendBatchTransactionAndConfirmResult>;
  reset: () => void;
}

function isExactOutputQuoteData(quote: QuoteData): quote is ExactOutputQuoteData {
  return "maxAmountIn" in quote;
}

function isExactInputQuoteData(quote: QuoteData): quote is ExactInputQuoteData {
  return "minAmountOut" in quote;
}

function buildQuoteParams(intent: SwapIntent<bigint>, route: SwapRoute, useNativeToken?: boolean): SwapQuoteParams {
  if (intent.mode === "exactOutput") {
    return {
      route,
      exactOutput: {
        currency: intent.exactCurrency,
        amount: intent.exactAmount.toString(),
      },
      useNativeToken,
    };
  }

  return {
    route,
    exactInput: {
      currency: intent.exactCurrency,
      amount: intent.exactAmount.toString(),
    },
    useNativeToken,
  };
}

function addQuoteSlippage(intent: SwapIntent<bigint>, quote: QuoteResponse, slippageBps: number): QuoteData {
  if (intent.mode === "exactOutput") {
    return {
      ...quote,
      maxAmountIn: calculateMaximumInput(quote.amountIn, slippageBps),
    };
  }

  return {
    ...quote,
    minAmountOut: calculateMinimumOutput(quote.amountOut, slippageBps),
  };
}

function requireExactOutputQuote(quote: QuoteData): ExactOutputQuoteData {
  if (!isExactOutputQuoteData(quote)) {
    throw new Error("Exact-output quote not available");
  }

  return quote;
}

function requireExactInputQuote(quote: QuoteData): ExactInputQuoteData {
  if (!isExactInputQuoteData(quote)) {
    throw new Error("Exact-input quote not available");
  }

  return quote;
}

function getMaxSpendAmount(intent: SwapIntent<bigint>, quote: QuoteData): bigint {
  return intent.mode === "exactOutput" ? requireExactOutputQuote(quote).maxAmountIn : intent.exactAmount;
}

async function buildSwapCallDataForIntent({
  sdk,
  intent,
  route,
  quote,
  recipient,
  permit2Signature,
  useNativeToken,
}: {
  sdk: UniswapSDK;
  intent: SwapIntent<bigint>;
  route: BuildSwapCallDataArgs["route"];
  quote: QuoteData;
  recipient: Address;
  permit2Signature?: Permit2BatchSignature;
  useNativeToken?: boolean;
}): Promise<BuildSwapCallDataResult> {
  if (intent.mode === "exactOutput") {
    const exactOutputQuote = requireExactOutputQuote(quote);
    return sdk.buildSwapCallData({
      route,
      exactOutput: {
        currency: intent.exactCurrency,
        amount: exactOutputQuote.amountOut,
      },
      maxAmountIn: exactOutputQuote.maxAmountIn,
      recipient,
      permit2Signature,
      useNativeToken,
    });
  }

  const exactInputQuote = requireExactInputQuote(quote);
  return sdk.buildSwapCallData({
    route,
    exactInput: {
      currency: intent.exactCurrency,
      amount: intent.exactAmount,
    },
    minAmountOut: exactInputQuote.minAmountOut,
    recipient,
    permit2Signature,
    useNativeToken,
  });
}

export function useSwap(params: UseSwapExactInputParams, options?: UseHookOptions): UseSwapReturn<"exactInput">;
export function useSwap(params: UseSwapExactOutputParams, options?: UseHookOptions): UseSwapReturn<"exactOutput">;
export function useSwap(params: UseSwapParams, options?: UseHookOptions): UseSwapReturn<"exactInput" | "exactOutput">;
export function useSwap(
  params: UseSwapParams,
  options: UseHookOptions = {},
): UseSwapReturn<"exactInput" | "exactOutput"> {
  const { route, recipient: recipientOverride, slippageBps: slippageBpsParam, useNativeToken } = params;
  const { enabled = true, refetchInterval = false, chainId: chainIdOverride } = options;
  const exactInput = params.exactInput;
  const exactOutput = params.exactOutput;
  const exactInputCurrency = exactInput?.currency;
  const exactInputAmount = exactInput?.amount;
  const exactOutputCurrency = exactOutput?.currency;
  const exactOutputAmount = exactOutput?.amount;

  const { sdk, chainId } = useUniswapSDK({ chainId: chainIdOverride });
  const { address: connectedAddress } = useAccount();
  const recipient = recipientOverride ?? connectedAddress;
  const slippageBps = slippageBpsParam ?? sdk.defaultSlippageTolerance ?? DEFAULT_SLIPPAGE_BPS;

  const wethAddress = sdk.getContractAddress("weth");
  const mappedRoute = useMemo(
    () =>
      mapRoute(route, ({ poolKey, hookData }) => ({
        poolKey: {
          currency0: poolKey.currency0 as Address,
          currency1: poolKey.currency1 as Address,
          fee: poolKey.fee,
          tickSpacing: poolKey.tickSpacing,
          hooks: poolKey.hooks as Address,
        },
        hookData,
      })),
    [route],
  );
  const intent = useMemo(() => {
    if (exactOutputCurrency && exactOutputAmount !== undefined) {
      return resolveSwapIntent({
        route: mappedRoute,
        exactOutput: {
          currency: exactOutputCurrency,
          amount: exactOutputAmount,
        },
        useNativeToken,
        wethAddress,
      });
    }

    if (exactInputCurrency && exactInputAmount !== undefined) {
      return resolveSwapIntent({
        route: mappedRoute,
        exactInput: {
          currency: exactInputCurrency,
          amount: exactInputAmount,
        },
        useNativeToken,
        wethAddress,
      });
    }

    throw new Error("Missing swap parameters: provide either exactInput or exactOutput.");
  }, [
    exactInputAmount,
    exactInputCurrency,
    exactOutputAmount,
    exactOutputCurrency,
    mappedRoute,
    useNativeToken,
    wethAddress,
  ]);
  const mode: SwapMode = intent.mode;
  const exactAmount = intent.exactAmount;
  const exactCurrency = intent.exactCurrency;
  const meta: SwapMeta = {
    resolvedCurrencyIn: intent.resolvedCurrencyIn,
    resolvedCurrencyOut: intent.resolvedCurrencyOut,
  };

  const quoteEnabled = enabled && exactAmount > 0n;
  const swapEnabled = quoteEnabled && !!connectedAddress;
  const universalRouter = sdk.getContractAddress("universalRouter");

  const quoteQuery = useQuery({
    queryKey: swapKeys.quote(mode, exactCurrency, route, exactAmount, slippageBps, !!useNativeToken, chainId),
    queryFn: async (): Promise<QuoteData> => {
      assertSdkInitialized(sdk);

      if (exactAmount === 0n) {
        throw new Error(`${intent.mode === "exactOutput" ? "Output" : "Input"} amount must be greater than zero`);
      }

      const quote = await sdk.getQuote(buildQuoteParams(intent, mappedRoute, useNativeToken));
      return addQuoteSlippage(intent, quote, slippageBps);
    },
    enabled: quoteEnabled,
    queryKeyHashFn: hashFn,
    refetchInterval,
  });

  const quote = quoteQuery.data;
  const inputCurrencyForSteps = meta.resolvedCurrencyIn;
  const isNativeInput = inputCurrencyForSteps.toLowerCase() === zeroAddress.toLowerCase();
  const requiresPermit2 = !isNativeInput;

  const { query: inputTokenQuery } = useToken(
    {
      tokenAddress: inputCurrencyForSteps,
    },
    {
      enabled: swapEnabled,
      chainId,
    },
  );

  const permit2Amount =
    intent.mode === "exactOutput"
      ? quote && isExactOutputQuoteData(quote)
        ? quote.maxAmountIn
        : 0n
      : intent.exactAmount;

  const permit2 = usePermit2(
    {
      tokens: [
        {
          address: inputCurrencyForSteps,
          amount: permit2Amount,
        },
      ],
      spender: universalRouter,
    },
    {
      enabled: swapEnabled && requiresPermit2,
      chainId,
    },
  );

  const swapTransaction = useTransaction({ chainId });
  const inputBalance = inputTokenQuery.data?.balance?.raw;

  const buildSwapTransactionCall = useCallback(
    async (signedPermit2?: Permit2SignedResult): Promise<WalletBatchCall> => {
      assertSdkInitialized(sdk);
      assertWalletConnected(connectedAddress);

      if (!quote) {
        throw new Error("Quote not available");
      }

      const maxSpendAmount = getMaxSpendAmount(intent, quote);

      if (inputBalance !== undefined && maxSpendAmount > inputBalance) {
        throw new Error("Insufficient balance for swap amount");
      }

      const permit2Signed = signedPermit2 ?? permit2.permit2.signed;
      if (!permit2Signed && permit2.permit2.isRequired) {
        throw new Error("Permit2 signature required");
      }

      const permit2Signature = permit2Signed?.kind === "batch" ? permit2Signed.data : undefined;
      const pools = await Promise.all(route.map(({ poolKey }) => sdk.getPool(poolKey)));
      const resolvedRoute = mapRoute(route, (hop, index) => ({ pool: pools[index]!, hookData: hop.hookData }));

      const swapCallData = await buildSwapCallDataForIntent({
        sdk,
        intent,
        route: resolvedRoute,
        quote,
        recipient: recipient ?? connectedAddress,
        permit2Signature,
        useNativeToken,
      });

      return {
        to: universalRouter,
        data: swapCallData.calldata,
        value: BigInt(swapCallData.value),
      };
    },
    [
      connectedAddress,
      intent,
      inputBalance,
      permit2.permit2,
      quote,
      recipient,
      route,
      sdk,
      universalRouter,
      useNativeToken,
    ],
  );

  const swapExecute = useCallback(
    async (signedPermit2?: Permit2SignedResult): Promise<Hex> => {
      const call = await buildSwapTransactionCall(signedPermit2);
      if (!call.data) {
        throw new Error("Swap calldata not available");
      }
      return swapTransaction.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
      });
    },
    [buildSwapTransactionCall, swapTransaction],
  );

  const swapExecuteBatch = useCallback(async (): Promise<SendBatchTransactionAndConfirmResult> => {
    if (!swapTransaction.isAtomicBatchSupported) {
      throw new Error("Atomic batch support is not available.");
    }

    const signedPermit2 = requiresPermit2 ? (permit2.permit2.signed ?? (await permit2.permit2.sign())) : undefined;
    const approvalCall = requiresPermit2
      ? await buildRequiredApprovalCall(permit2.approvals[0], inputCurrencyForSteps, permit2Amount)
      : undefined;
    const swapCall = await buildSwapTransactionCall(signedPermit2);

    const result = await swapTransaction.sendBatchTransactionAndConfirm({
      calls: [...[approvalCall].filter((call): call is NonNullable<typeof call> => call !== undefined), swapCall],
    });

    if (result.status.status === "success" && approvalCall) {
      void permit2.approvals[0].allowance.refetch();
    }

    return result;
  }, [requiresPermit2, permit2, inputCurrencyForSteps, permit2Amount, buildSwapTransactionCall, swapTransaction]);

  const currentStep: SwapStep = (() => {
    if (!quote || quoteQuery.isLoading || !connectedAddress) {
      return "quote";
    }

    if (requiresPermit2) {
      if (permit2.approvals[0].isRequired === undefined || permit2.approvals[0].isRequired) {
        return "approval";
      }
      if (permit2.permit2.isRequired && !permit2.permit2.isSigned) {
        return "permit2";
      }
    }

    if (swapTransaction.status !== "confirmed") {
      return "swap";
    }

    return "completed";
  })();

  const executeAll = useCallback(async (): Promise<Hex> => {
    const signedPermit2 = await permit2.approveAndSign();
    return swapExecute(signedPermit2);
  }, [permit2, swapExecute]);

  const reset = useCallback(() => {
    permit2.reset();
    swapTransaction.reset();
  }, [permit2, swapTransaction]);

  return {
    steps: {
      quote: quoteQuery as UseQueryResult<QuoteDataByMode<"exactInput" | "exactOutput">, Error>,
      approval: permit2.approvals[0],
      permit2: permit2.permit2,
      swap: {
        transaction: swapTransaction,
        execute: () => swapExecute(),
        executeBatch: swapExecuteBatch,
      },
    },
    meta,
    currentStep,
    executeAll,
    executeBatch: swapExecuteBatch,
    reset,
  };
}
