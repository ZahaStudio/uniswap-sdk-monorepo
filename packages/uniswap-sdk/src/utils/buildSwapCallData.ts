import type { Pool } from "@uniswap/v4-sdk";
import type { Address, Hex } from "viem";

import { CommandType, ROUTER_AS_RECIPIENT, RoutePlanner } from "@uniswap/universal-router-sdk";
import { Actions, V4Planner } from "@uniswap/v4-sdk";
import { utility } from "hookmate/abi";
import { encodeFunctionData, isHex, zeroAddress } from "viem";

import type { UniswapSDKInstance } from "@/core/sdk";
import type { Permit2BatchSignature } from "@/utils/preparePermit2BatchData";
import type { SwapRouteWithPools } from "@/utils/swapRoute";

import { resolveSwapIntent, routeWithPoolsToSwapRoute, type SwapIntent } from "@/internal/swap";
import { getDefaultDeadline } from "@/utils/getDefaultDeadline";

/**
 * Parameters for building a v4 swap
 */
interface BuildSwapCallDataCommonArgs {
  /** Ordered list of pools to route through. A single-hop swap is a route with one entry. */
  route: SwapRouteWithPools;
  recipient: Address;
  /** Deadline duration in seconds from now. Defaults to the SDK instance's `defaultDeadline`. */
  deadlineDuration?: number;
  /** Optional Permit2 batch signature for token approval */
  permit2Signature?: Permit2BatchSignature;
  /** When true, wraps/unwraps the native token for WETH-denominated pools. */
  useNativeToken?: boolean;
}

interface BuildSwapCallDataExactInputArgs extends BuildSwapCallDataCommonArgs {
  exactInput: {
    /** Input currency for the first hop in the route. */
    currency: Address;
    amount: bigint;
  };
  minAmountOut: bigint;
  exactOutput?: never;
  maxAmountIn?: never;
}

interface BuildSwapCallDataExactOutputArgs extends BuildSwapCallDataCommonArgs {
  exactOutput: {
    /** Output currency for the final hop in the route. */
    currency: Address;
    amount: bigint;
  };
  maxAmountIn: bigint;
  exactInput?: never;
  minAmountOut?: never;
}

export type BuildSwapCallDataArgs = BuildSwapCallDataExactInputArgs | BuildSwapCallDataExactOutputArgs;

export interface BuildSwapCallDataResult {
  /** Encoded Universal Router calldata for the swap transaction. */
  calldata: Hex;
  /** Native currency value to send with the transaction. */
  value: string;
}

type ExactInputSwapPlan = {
  tradeType: "exactInput";
  amountIn: bigint;
  minAmountOut: bigint;
  unwrapAmountMinimum: bigint;
};

type ExactOutputSwapPlan = {
  tradeType: "exactOutput";
  amountOut: bigint;
  maxAmountIn: bigint;
  unwrapAmountMinimum: bigint;
};

type SwapPlan = ExactInputSwapPlan | ExactOutputSwapPlan;

/**
 * Builds calldata for a Uniswap v4 swap.
 */
export async function buildSwapCallData(
  params: BuildSwapCallDataArgs,
  instance: UniswapSDKInstance,
): Promise<BuildSwapCallDataResult> {
  const { route, permit2Signature, recipient, deadlineDuration, useNativeToken } = params;
  const v4Planner = new V4Planner();
  const routePlanner = new RoutePlanner();
  const routeWithPoolKeys = routeWithPoolsToSwapRoute(route);
  const intent = resolveSwapIntent({ ...params, route: routeWithPoolKeys, wethAddress: instance.contracts.weth });
  const swapPlan = resolveSwapPlan(intent, params);
  const inputPool = route[0].pool;
  const outputHop = route.at(-1);
  if (outputHop === undefined) {
    throw new Error("Swap route must contain at least one hop.");
  }
  const outputPool = outputHop.pool;

  const inputCurrency = intent.requestedCurrencyIn;
  const outputCurrency = intent.requestedCurrencyOut;

  const inputCurrencyObject = getCurrencyFromPool(inputPool, inputCurrency);
  const outputCurrencyObject = getCurrencyFromPool(outputPool, outputCurrency);

  const wethAddress = instance.contracts.weth.toLowerCase();
  const wrapInput = !!useNativeToken && inputCurrency.toLowerCase() === wethAddress;
  const unwrapOutput = !!useNativeToken && outputCurrency.toLowerCase() === wethAddress;
  const inputIsNative = inputCurrency.toLowerCase() === zeroAddress.toLowerCase();
  const sendsNativeInput = wrapInput || inputIsNative;
  const inputCurrencyPaymentAmount = getInputCurrencyPaymentAmount(swapPlan);

  if (swapPlan.tradeType === "exactOutput") {
    v4Planner.addAction(Actions.SWAP_EXACT_OUT, [
      {
        currencyOut: outputCurrency,
        path: intent.path,
        amountOut: swapPlan.amountOut.toString(),
        amountInMaximum: swapPlan.maxAmountIn.toString(),
      },
    ]);
  } else {
    v4Planner.addAction(Actions.SWAP_EXACT_IN, [
      {
        currencyIn: inputCurrency,
        path: intent.path,
        amountIn: swapPlan.amountIn.toString(),
        amountOutMinimum: swapPlan.minAmountOut.toString(),
      },
    ]);
  }

  // For exact-input swaps the input debt equals amountIn, so an explicit settle amount is safe.
  // For exact-output swaps the debt is only known at execution time; settling the full
  // maxAmountIn would leave a positive delta and revert with CurrencyNotSettled, so the
  // settle amount is omitted (OPEN_DELTA) and leftover funds are returned by SWEEP/UNWRAP.
  const settleAmount =
    sendsNativeInput && swapPlan.tradeType === "exactInput" ? toPlannerAmount(swapPlan.amountIn) : undefined;
  v4Planner.addSettle(inputCurrencyObject, !sendsNativeInput, settleAmount);
  v4Planner.addTake(outputCurrencyObject, unwrapOutput ? ROUTER_AS_RECIPIENT : recipient);

  const deadline = await getDefaultDeadline(instance, deadlineDuration);
  const encodedActions = v4Planner.finalize();
  const finalInputs: Hex[] = [];

  if (permit2Signature) {
    routePlanner.addCommand(CommandType.PERMIT2_PERMIT_BATCH, [
      permit2Signature.permitBatch,
      permit2Signature.signature,
    ]);
    finalInputs.push(getLastPlannerInput(routePlanner));
  }

  if (wrapInput) {
    routePlanner.addCommand(CommandType.WRAP_ETH, [ROUTER_AS_RECIPIENT, inputCurrencyPaymentAmount.toString()]);
    finalInputs.push(getLastPlannerInput(routePlanner));
  }

  routePlanner.addCommand(CommandType.V4_SWAP, [encodedActions]);
  finalInputs.push(getLastPlannerInput(routePlanner));

  if (unwrapOutput) {
    routePlanner.addCommand(CommandType.UNWRAP_WETH, [recipient, swapPlan.unwrapAmountMinimum.toString()]);
    finalInputs.push(getLastPlannerInput(routePlanner));
  }

  if (swapPlan.tradeType === "exactOutput" && wrapInput) {
    routePlanner.addCommand(CommandType.UNWRAP_WETH, [recipient, "0"]);
    finalInputs.push(getLastPlannerInput(routePlanner));
  }

  if (swapPlan.tradeType === "exactOutput" && inputCurrency.toLowerCase() === zeroAddress.toLowerCase()) {
    routePlanner.addCommand(CommandType.SWEEP, [zeroAddress, recipient, "0"]);
    finalInputs.push(getLastPlannerInput(routePlanner));
  }

  const calldata = encodeFunctionData({
    abi: utility.UniversalRouterArtifact.abi,
    functionName: "execute",
    args: [getPlannerCommands(routePlanner), finalInputs, deadline],
  });

  return {
    calldata,
    value: sendsNativeInput ? inputCurrencyPaymentAmount.toString() : "0",
  };
}

function getInputCurrencyPaymentAmount(swapPlan: SwapPlan): bigint {
  return swapPlan.tradeType === "exactInput" ? swapPlan.amountIn : swapPlan.maxAmountIn;
}

function toPlannerAmount(amount: bigint): Parameters<V4Planner["addSettle"]>[2] {
  // V4Planner forwards this value into ABI encoding and accepts scalar strings at runtime.
  return amount.toString() as never;
}

function resolveSwapPlan(intent: SwapIntent<bigint>, params: BuildSwapCallDataArgs): SwapPlan {
  if (intent.mode === "exactOutput") {
    const amount = intent.exactAmount;
    const maxAmountIn = "maxAmountIn" in params ? params.maxAmountIn : undefined;

    if (amount <= 0n) {
      throw new Error(`Invalid exactOutput.amount: ${amount}. Must be a positive value.`);
    }

    if (maxAmountIn === undefined) {
      throw new Error("Missing maxAmountIn.");
    }

    if (maxAmountIn <= 0n) {
      throw new Error(`Invalid maxAmountIn: ${maxAmountIn}. Must be a positive value.`);
    }

    return {
      tradeType: "exactOutput",
      amountOut: amount,
      maxAmountIn,
      unwrapAmountMinimum: amount,
    };
  }

  const minAmountOut = "minAmountOut" in params ? params.minAmountOut : undefined;
  const amount = intent.exactAmount;

  if (amount <= 0n) {
    throw new Error(`Invalid exactInput.amount: ${amount}. Must be a positive value.`);
  }

  if (minAmountOut === undefined) {
    throw new Error("Missing minAmountOut.");
  }

  if (minAmountOut < 0n) {
    throw new Error(`Invalid minAmountOut: ${minAmountOut}. Must be non-negative.`);
  }

  return {
    tradeType: "exactInput",
    amountIn: amount,
    minAmountOut,
    unwrapAmountMinimum: minAmountOut,
  };
}

function getLastPlannerInput(routePlanner: RoutePlanner): Hex {
  const input = routePlanner.inputs.at(-1);
  if (input === undefined || !isHex(input)) {
    throw new Error("Missing encoded planner input.");
  }

  return input;
}

function getPlannerCommands(routePlanner: RoutePlanner): Hex {
  if (!isHex(routePlanner.commands)) {
    throw new Error("Invalid encoded route planner commands.");
  }

  return routePlanner.commands;
}

function getCurrencyFromPool(pool: Pool, address: Address) {
  if (pool.poolKey.currency0.toLowerCase() === address.toLowerCase()) {
    return pool.currency0;
  }

  if (pool.poolKey.currency1.toLowerCase() === address.toLowerCase()) {
    return pool.currency1;
  }

  throw new Error(`Invalid swap route: first hop does not include currency ${address.toLowerCase()}.`);
}
