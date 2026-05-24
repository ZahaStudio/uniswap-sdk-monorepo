import type { UniswapSDKInstance } from "@/core/sdk";
import type { GetPositionResponse } from "@/utils/getPosition";
import type { GetUncollectedFeesResponse } from "@/utils/getUncollectedFees";

import { buildPositionFromInfo } from "@/utils/getPosition";
import { getPositionInfo } from "@/utils/getPositionInfo";
import { getUncollectedFeesFromPositionInfo } from "@/utils/getUncollectedFees";

export interface GetPositionWithFeesResponse extends GetPositionResponse {
  periphery: {
    uncollectedFees: GetUncollectedFeesResponse;
  };
}

export async function getPositionWithFees(
  tokenId: string,
  instance: UniswapSDKInstance,
): Promise<GetPositionWithFeesResponse> {
  const positionInfo = await getPositionInfo(tokenId, instance);
  const position = buildPositionFromInfo(positionInfo);
  const uncollectedFees = await getUncollectedFeesFromPositionInfo(positionInfo, instance);

  return {
    ...position,
    periphery: {
      uncollectedFees,
    },
  };
}
