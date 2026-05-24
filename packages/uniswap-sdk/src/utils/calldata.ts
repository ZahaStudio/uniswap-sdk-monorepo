import type { Hex } from "viem";

import { isHex } from "viem";

export function toHexCalldata(calldata: string): Hex {
  if (!isHex(calldata)) {
    throw new Error("Generated calldata is not valid hex.");
  }

  return calldata;
}
