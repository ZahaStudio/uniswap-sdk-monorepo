import { utility } from "hookmate/abi";
import { decodeAbiParameters, decodeFunctionData, type Hex } from "viem";
import { unichain } from "viem/chains";

import { UniswapSDK } from "@/core/sdk";
import {
  UNICHAIN_ETH_TO_WETH_ROUTE,
  UNICHAIN_POOL_KEY,
  UNICHAIN_TOKENS,
  UNICHAIN_WETH_POOL_KEY,
} from "@/test/fixtures/unichain";
import { TEST_RECIPIENT } from "@/test/integration/constants";
import { createPinnedUnichainClient } from "@/test/integration/pinnedClient";
import { mapRoute } from "@/utils/swapRoute";

describe("buildSwapCallData (unichain rpc)", () => {
  it("builds universal router calldata for a single-hop route", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, , deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x10");
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("0");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("treats exactOutput: undefined as exact-input params", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      exactOutput: undefined,
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
    } as never);

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, , deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x10");
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("0");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("builds universal router calldata for a single-hop exact-output route", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactOutput: {
        currency: UNICHAIN_TOKENS.ETH,
        amount: 518374739793346n,
      },
      maxAmountIn: 1_005_000n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, , deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x10");
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("0");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("builds universal router calldata for a multi-hop route", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pools = await Promise.all(UNICHAIN_ETH_TO_WETH_ROUTE.map(({ poolKey }) => sdk.getPool(poolKey)));

    const { calldata, value } = await sdk.buildSwapCallData({
      route: mapRoute(UNICHAIN_ETH_TO_WETH_ROUTE, (_, index) => ({ pool: pools[index]! })),
      exactInput: {
        currency: UNICHAIN_TOKENS.ETH,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    const [actions, v4Params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inputs[0]!);
    const [settleCurrency, settleAmount, payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
      v4Params[1]!,
    );

    expect(commands).toBe("0x10");
    expect(actions).toBe("0x070b0e");
    expect(settleCurrency).toBe(UNICHAIN_TOKENS.ETH);
    expect(settleAmount).toBe(1_000_000n);
    expect(payerIsUser).toBe(false);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("1000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("sets native value and settle amount for exact-input swaps with native pool input", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.ETH,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    const [actions, v4Params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inputs[0]!);
    const [settleCurrency, settleAmount, payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
      v4Params[1]!,
    );

    expect(commands).toBe("0x10");
    expect(actions).toBe("0x070b0e");
    expect(settleCurrency).toBe(UNICHAIN_TOKENS.ETH);
    expect(settleAmount).toBe(1_000_000n);
    expect(payerIsUser).toBe(false);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("1000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("sets native value for exact-output swaps with native pool input", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactOutput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      maxAmountIn: 10_000_000_000_000_000n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    const [actions, v4Params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inputs[0]!);
    const [settleCurrency, settleAmount, payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
      v4Params[1]!,
    );

    expect(commands).toBe("0x1004");
    expect(inputs).toHaveLength(2);
    expect(actions).toBe("0x090b0e");
    expect(settleCurrency).toBe(UNICHAIN_TOKENS.ETH);
    // OPEN_DELTA: settle only the actual debt; the slippage buffer is returned by SWEEP.
    expect(settleAmount).toBe(0n);
    expect(payerIsUser).toBe(false);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("10000000000000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("encodes custom hook data in the v4 swap path", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const pool = await sdk.getPool(UNICHAIN_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool, hookData: "0x1234abcd" }],
      exactInput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    const [, inputs] = decoded.args as [Hex, Hex[], bigint];
    const [, v4Params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inputs[0]!);

    const [swapParams] = decodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { name: "currencyIn", type: "address" },
            {
              name: "path",
              type: "tuple[]",
              components: [
                { name: "intermediateCurrency", type: "address" },
                { name: "fee", type: "uint256" },
                { name: "tickSpacing", type: "int24" },
                { name: "hooks", type: "address" },
                { name: "hookData", type: "bytes" },
              ],
            },
            { name: "amountIn", type: "uint128" },
            { name: "amountOutMinimum", type: "uint128" },
          ],
        },
      ],
      v4Params[0]!,
    );

    expect(swapParams.path).toHaveLength(1);
    expect(swapParams.path[0]?.hookData).toBe("0x1234abcd");
    expect(value).toBe("0");
  });

  it("adds WRAP_ETH command when useNativeToken is true and input is WETH", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_WETH_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.WETH,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
      useNativeToken: true,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x0b10");
    expect(inputs).toHaveLength(2);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("1000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("adds UNWRAP_WETH command when useNativeToken is true and output is WETH", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_WETH_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
      useNativeToken: true,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x100c");
    expect(inputs).toHaveLength(2);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("0");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("adds both WRAP_ETH and UNWRAP_WETH commands when a route starts and ends with WETH", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_WETH_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }, { pool }],
      exactInput: {
        currency: UNICHAIN_TOKENS.WETH,
        amount: 1_000_000n,
      },
      minAmountOut: 0n,
      recipient: TEST_RECIPIENT,
      useNativeToken: true,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x0b100c");
    expect(inputs).toHaveLength(3);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("1000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });

  it("refunds wrapped native input for exact-output swaps", async () => {
    const client = createPinnedUnichainClient();
    const sdk = UniswapSDK.create(client, unichain.id);
    const block = await client.getBlock();
    const expectedDeadline = block.timestamp + BigInt(sdk.defaultDeadline);
    const pool = await sdk.getPool(UNICHAIN_WETH_POOL_KEY);

    const { calldata, value } = await sdk.buildSwapCallData({
      route: [{ pool }],
      exactOutput: {
        currency: UNICHAIN_TOKENS.USDC,
        amount: 1_000_000n,
      },
      maxAmountIn: 10_000_000_000_000_000n,
      recipient: TEST_RECIPIENT,
      useNativeToken: true,
    });

    const decoded = decodeFunctionData({
      abi: utility.UniversalRouterArtifact.abi,
      data: calldata,
    });

    expect(decoded.functionName).toBe("execute");

    const [commands, inputs, deadline] = decoded.args as [Hex, Hex[], bigint];
    expect(commands).toBe("0x0b100c");
    expect(inputs).toHaveLength(3);
    expect(deadline).toBe(expectedDeadline);
    expect(value).toBe("10000000000000000");
    expect(calldata).toMatch(/^0x[0-9a-f]+$/);
  });
});
