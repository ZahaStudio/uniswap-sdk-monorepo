import type { Hex } from "viem";

import { Token } from "@uniswap/sdk-core";
import { Pool } from "@uniswap/v4-sdk";
import { v4 } from "hookmate/abi";
import { decodeAbiParameters, decodeFunctionData, getAddress, zeroAddress } from "viem";

import type { UniswapSDKInstance } from "@/core/sdk";

import { buildAddLiquidityCallData } from "@/utils/buildAddLiquidityCallData";

const CHAIN_ID = 130;
const SQRT_PRICE_1_1 = "79228162514264337593543950336";
const TEST_RECIPIENT = getAddress("0x1000000000000000000000000000000000000001");

const TOKEN_A = new Token(CHAIN_ID, getAddress("0x078d782b760474a361dda0af3839290b0ef57ad6"), 6, "USDC", "USD Coin");
const TOKEN_B = new Token(
  CHAIN_ID,
  getAddress("0x4200000000000000000000000000000000000006"),
  18,
  "WETH",
  "Wrapped Ether",
);

const pool = new Pool(TOKEN_A, TOKEN_B, 3000, 60, zeroAddress, SQRT_PRICE_1_1, "1000000000000", 0);

const BLOCK_TIMESTAMP = 1_700_000_000n;

function createInstance(): UniswapSDKInstance {
  return {
    client: {
      getBlock: vi.fn().mockResolvedValue({ timestamp: BLOCK_TIMESTAMP }),
    },
    chainId: CHAIN_ID,
    contracts: {},
    defaultDeadline: 600,
    defaultSlippageTolerance: 50,
  } as unknown as UniswapSDKInstance;
}

function decodeModifyLiquidities(calldata: Hex) {
  const decoded = decodeFunctionData({
    abi: v4.PositionManagerArtifact.abi,
    data: calldata,
  });

  expect(decoded.functionName).toBe("modifyLiquidities");

  const [unlockData, deadline] = decoded.args as [Hex, bigint];
  const [actions, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], unlockData);

  return { actions, params, deadline };
}

describe("buildAddLiquidityCallData", () => {
  it("encodes MINT_POSITION + SETTLE_PAIR when a recipient is provided", async () => {
    const { calldata, value } = await buildAddLiquidityCallData(
      {
        pool,
        amount0: 1_000_000n,
        recipient: TEST_RECIPIENT,
      },
      createInstance(),
    );

    const { actions, deadline } = decodeModifyLiquidities(calldata);

    expect(actions).toBe("0x020d");
    expect(deadline).toBe(BLOCK_TIMESTAMP + 600n);
    expect(BigInt(value)).toBe(0n);
  });

  it("encodes INCREASE_LIQUIDITY + CLOSE_CURRENCY pair when a tokenId is provided", async () => {
    const { calldata, value } = await buildAddLiquidityCallData(
      {
        pool,
        amount0: 1_000_000n,
        tokenId: "123",
      },
      createInstance(),
    );

    const { actions, params, deadline } = decodeModifyLiquidities(calldata);

    expect(actions).toBe("0x001212");
    expect(deadline).toBe(BLOCK_TIMESTAMP + 600n);
    expect(BigInt(value)).toBe(0n);

    const [increaseTokenId, increaseLiquidity] = decodeAbiParameters(
      [
        { name: "tokenId", type: "uint256" },
        { name: "liquidity", type: "uint256" },
        { name: "amount0Max", type: "uint128" },
        { name: "amount1Max", type: "uint128" },
        { name: "hookData", type: "bytes" },
      ],
      params[0]!,
    );

    expect(increaseTokenId).toBe(123n);
    expect(increaseLiquidity).toBeGreaterThan(0n);
  });

  it("does not require both amounts when increasing on a zero-liquidity pool", async () => {
    const emptyPool = new Pool(TOKEN_A, TOKEN_B, 3000, 60, zeroAddress, SQRT_PRICE_1_1, "0", 0);

    const { calldata } = await buildAddLiquidityCallData(
      {
        pool: emptyPool,
        amount0: 1_000_000n,
        tokenId: "123",
      },
      createInstance(),
    );

    // Increase must never trigger pool-creation logic, even when pool liquidity is zero.
    const { actions } = decodeModifyLiquidities(calldata);
    expect(actions).toBe("0x001212");
  });
});
