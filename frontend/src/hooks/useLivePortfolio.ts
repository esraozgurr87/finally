import { useMemo } from "react";
import { revalue } from "@/core/portfolio";
import type { Portfolio } from "@/core/types";
import { usePrices } from "./usePrices";

export function useLivePortfolio(portfolio: Portfolio): Portfolio {
  const prices = usePrices();
  return useMemo(() => revalue(portfolio, prices), [portfolio, prices]);
}
