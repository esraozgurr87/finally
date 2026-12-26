import type { Prices } from "./priceStore";
import type { Portfolio } from "./types";

export const STARTING_CASH = 10_000;

/** Revalues a fetched portfolio at the latest streamed prices. */
export function revalue(portfolio: Portfolio, prices: Prices): Portfolio {
  const valued = portfolio.positions.map((position) => {
    const current_price = prices[position.ticker]?.price ?? position.current_price;
    const cost = position.quantity * position.avg_cost;
    const market_value = position.quantity * current_price;
    const unrealized_pnl = market_value - cost;
    return {
      ...position,
      current_price,
      market_value,
      unrealized_pnl,
      unrealized_pnl_percent: cost ? (unrealized_pnl / cost) * 100 : 0,
    };
  });
  const positions_value = valued.reduce((sum, p) => sum + p.market_value, 0);
  const unrealized_pnl = valued.reduce((sum, p) => sum + p.unrealized_pnl, 0);
  const cost = positions_value - unrealized_pnl;
  return {
    cash_balance: portfolio.cash_balance,
    positions_value,
    total_value: portfolio.cash_balance + positions_value,
    unrealized_pnl,
    unrealized_pnl_percent: cost ? (unrealized_pnl / cost) * 100 : 0,
    positions: valued.map((p) => ({ ...p, weight: positions_value ? p.market_value / positions_value : 0 })),
  };
}
