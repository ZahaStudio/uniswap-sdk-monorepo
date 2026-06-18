import type { Hex } from "viem";

import { Ether, Token } from "@uniswap/sdk-core";
import { Pool } from "@uniswap/v4-sdk";
import { utility } from "hookmate/abi";
import { decodeAbiParameters, decodeFunctionData, getAddress, zeroAddress } from "viem";

import type { UniswapSDKInstance } from "@/core/sdk";

import { buildSwapCallData } from "@/utils/buildSwapCallData";

const CHAIN_ID = 130;
const SQRT_PRICE_1_1 = "79228162514264337593543950336";
const WETH_ADDRESS = getAddress("0x4200000000000000000000000000000000000006");
const TEST_RECIPIENT = getAddress("0x1000000000000000000000000000000000000001");

const USDC = new Token(CHAIN_ID, getAddress("0x078d782b760474a361dda0af3839290b0ef57ad6"), 6, "USDC", "USD Coin");
const NATIVE = Ether.onChain(CHAIN_ID);

const nativePool = new Pool(NATIVE, USDC, 3000, 60, zeroAddress, SQRT_PRICE_1_1, "1000000000000", 0);

const BLOCK_TIMESTAMP = 1_700_000_000n;

function createInstance(): UniswapSDKInstance {
  return {
    client: {
      getBlock: vi.fn().mockResolvedValue({ timestamp: BLOCK_TIMESTAMP }),
    },
    chainId: CHAIN_ID,
    contracts: { weth: WETH_ADDRESS },
    defaultDeadline: 600,
    defaultSlippageTolerance: 50,
  } as unknown as UniswapSDKInstance;
}

function decodeV4Swap(calldata: Hex) {
  const decoded = decodeFunctionData({
    abi: utility.UniversalRouterArtifact.abi,
    data: calldata,
  });

  const [commands, inputs] = decoded.args as [Hex, Hex[], bigint];
  const [actions, v4Params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inputs[0]!);
  const [settleCurrency, settleAmount, payerIsUser] = decodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
    v4Params[1]!,
  );

  return { commands, actions, settleCurrency, settleAmount, payerIsUser };
}

describe("buildSwapCallData settle encoding", () => {
  it("settles the exact debt for exact-input swaps with native input", async () => {
    const { calldata, value } = await buildSwapCallData(
      {
        route: [{ pool: nativePool }],
        exactInput: {
          currency: zeroAddress,
          amount: 2_000_000n,
        },
        minAmountOut: 1n,
        recipient: TEST_RECIPIENT,
      },
      createInstance(),
    );

    const { commands, actions, settleCurrency, settleAmount, payerIsUser } = decodeV4Swap(calldata);

    expect(commands).toBe("0x10");
    expect(actions).toBe("0x070b0e");
    expect(settleCurrency).toBe(zeroAddress);
    expect(settleAmount).toBe(2_000_000n);
    expect(payerIsUser).toBe(false);
    expect(value).toBe("2000000");
  });

  it("settles the open delta for exact-output swaps with native input", async () => {
    const { calldata, value } = await buildSwapCallData(
      {
        route: [{ pool: nativePool }],
        exactOutput: {
          currency: USDC.address as Hex,
          amount: 1_000_000n,
        },
        maxAmountIn: 5_000_000n,
        recipient: TEST_RECIPIENT,
      },
      createInstance(),
    );

    const { commands, actions, settleCurrency, settleAmount, payerIsUser } = decodeV4Swap(calldata);

    // V4_SWAP followed by SWEEP returning unspent native input.
    expect(commands).toBe("0x1004");
    expect(actions).toBe("0x090b0e");
    expect(settleCurrency).toBe(zeroAddress);
    // OPEN_DELTA (0): settling the explicit maxAmountIn would over-settle and revert
    // with CurrencyNotSettled because the swap consumes less than the slippage cap.
    expect(settleAmount).toBe(0n);
    expect(payerIsUser).toBe(false);
    // The full slippage cap is still sent as native value; SWEEP refunds the remainder.
    expect(value).toBe("5000000");
  });

  it("settles the open delta for exact-output swaps with ERC-20 input", async () => {
    const { calldata, value } = await buildSwapCallData(
      {
        route: [{ pool: nativePool }],
        exactOutput: {
          currency: zeroAddress,
          amount: 1_000_000n,
        },
        maxAmountIn: 5_000_000n,
        recipient: TEST_RECIPIENT,
      },
      createInstance(),
    );

    const { commands, settleCurrency, settleAmount, payerIsUser } = decodeV4Swap(calldata);

    expect(commands).toBe("0x10");
    expect(settleCurrency).toBe(USDC.address);
    expect(settleAmount).toBe(0n);
    expect(payerIsUser).toBe(true);
    expect(value).toBe("0");
  });
});
