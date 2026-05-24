import type { Address } from "viem";

import { zeroAddress } from "viem";

import {
  mapRoute,
  resolveSwapRouteExactInput,
  resolveSwapRouteExactOutput,
  type RoutePathKey,
  type SwapRoute,
  type SwapRouteWithPools,
} from "@/utils/swapRoute";

export interface SwapCurrencyMeta {
  requestedCurrencyIn: Address;
  requestedCurrencyOut: Address;
  resolvedCurrencyIn: Address;
  resolvedCurrencyOut: Address;
}

export type SwapMode = "exactInput" | "exactOutput";

interface SwapSide<TAmount> {
  currency: Address;
  amount: TAmount;
}

interface SwapIntentBase {
  mode: SwapMode;
  exactCurrency: Address;
  path: [RoutePathKey, ...RoutePathKey[]];
  requestedCurrencyIn: Address;
  requestedCurrencyOut: Address;
  resolvedCurrencyIn: Address;
  resolvedCurrencyOut: Address;
}

export interface ExactInputSwapIntent<TAmount> extends SwapIntentBase {
  mode: "exactInput";
  exactAmount: TAmount;
}

export interface ExactOutputSwapIntent<TAmount> extends SwapIntentBase {
  mode: "exactOutput";
  exactAmount: TAmount;
}

export type SwapIntent<TAmount = unknown> = ExactInputSwapIntent<TAmount> | ExactOutputSwapIntent<TAmount>;

interface ExactInputCurrencyArgs<TAmount = unknown> {
  route: SwapRoute;
  exactInput: SwapSide<TAmount>;
  exactOutput?: never;
  useNativeToken?: boolean;
  wethAddress: Address;
}

interface ExactOutputCurrencyArgs<TAmount = unknown> {
  route: SwapRoute;
  exactOutput: SwapSide<TAmount>;
  exactInput?: never;
  useNativeToken?: boolean;
  wethAddress: Address;
}

export type ResolveSwapIntentArgs<TAmount = unknown> =
  | ExactInputCurrencyArgs<TAmount>
  | ExactOutputCurrencyArgs<TAmount>;

export type ResolveSwapCurrencyMetaArgs = ResolveSwapIntentArgs;

function hasSwapSide<TAmount>(value: unknown): value is SwapSide<TAmount> {
  return (
    value !== undefined &&
    value !== null &&
    typeof value === "object" &&
    "currency" in value &&
    "amount" in value
  );
}

export function routeWithPoolsToSwapRoute(route: SwapRouteWithPools): SwapRoute {
  return mapRoute(route, ({ pool, hookData }) => ({ poolKey: pool.poolKey, hookData }));
}

export function resolveSwapIntent<TAmount>(args: ResolveSwapIntentArgs<TAmount>): SwapIntent<TAmount> {
  const { route, useNativeToken, wethAddress } = args;
  const nativeAddress = zeroAddress;
  const normalizedWethAddress = wethAddress.toLowerCase();
  const firstHopPoolKey = route[0].poolKey;
  const lastHopPoolKey = route[route.length - 1]!.poolKey;
  const firstHopSupportsNativeInput =
    firstHopPoolKey.currency0.toLowerCase() === nativeAddress ||
    firstHopPoolKey.currency1.toLowerCase() === nativeAddress;
  const lastHopSupportsNativeOutput =
    lastHopPoolKey.currency0.toLowerCase() === nativeAddress ||
    lastHopPoolKey.currency1.toLowerCase() === nativeAddress;

  const exactOutput = hasSwapSide<TAmount>(args.exactOutput) ? args.exactOutput : undefined;
  const exactInput = hasSwapSide<TAmount>(args.exactInput) ? args.exactInput : undefined;

  if (exactInput && exactOutput) {
    throw new Error("Conflicting swap parameters: provide exactInput or exactOutput, not both.");
  }
  if (!exactInput && !exactOutput) {
    throw new Error("Missing swap parameters: provide either exactInput or exactOutput.");
  }

  const mode: SwapMode = exactOutput ? "exactOutput" : "exactInput";
  const exactSide = exactOutput ?? exactInput;
  if (!exactSide) {
    throw new Error("Missing swap parameters: provide either exactInput or exactOutput.");
  }

  let path: [RoutePathKey, ...RoutePathKey[]];
  let requestedCurrencyIn: Address;
  let requestedCurrencyOut: Address;

  if (mode === "exactOutput") {
    const routeResolution = resolveSwapRouteExactOutput(exactSide.currency, route);
    path = routeResolution.path;
    requestedCurrencyIn = routeResolution.inputCurrency;
    requestedCurrencyOut = exactSide.currency;
  } else {
    const routeResolution = resolveSwapRouteExactInput(exactSide.currency, route);
    path = routeResolution.path;
    requestedCurrencyIn = exactSide.currency;
    requestedCurrencyOut = routeResolution.outputCurrency;
  }

  const resolvedCurrencyIn =
    useNativeToken && requestedCurrencyIn.toLowerCase() === normalizedWethAddress && !firstHopSupportsNativeInput
      ? zeroAddress
      : requestedCurrencyIn;
  const resolvedCurrencyOut =
    useNativeToken && requestedCurrencyOut.toLowerCase() === normalizedWethAddress && !lastHopSupportsNativeOutput
      ? zeroAddress
      : requestedCurrencyOut;

  return {
    mode,
    exactCurrency: exactSide.currency,
    exactAmount: exactSide.amount,
    path,
    requestedCurrencyIn,
    requestedCurrencyOut,
    resolvedCurrencyIn,
    resolvedCurrencyOut,
  };
}

export function resolveSwapCurrencyMeta(args: ResolveSwapCurrencyMetaArgs): SwapCurrencyMeta {
  const { requestedCurrencyIn, requestedCurrencyOut, resolvedCurrencyIn, resolvedCurrencyOut } =
    resolveSwapIntent(args);
  return {
    requestedCurrencyIn,
    requestedCurrencyOut,
    resolvedCurrencyIn,
    resolvedCurrencyOut,
  };
}
