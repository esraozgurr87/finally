export type Direction = "up" | "down" | "flat";

export interface PriceUpdate {
  ticker: string;
  price: number;
  previous_price: number;
  /** Unix seconds. */
  timestamp: number;
  change: number;
  change_percent: number;
  direction: Direction;
  previous_close: number | null;
  day_change: number | null;
  day_change_percent: number | null;
}

export interface WatchlistItem {
  ticker: string;
  added_at: string;
  price: number | null;
  previous_price: number | null;
  change: number | null;
  change_percent: number | null;
  direction: Direction | null;
  previous_close: number | null;
  day_change: number | null;
  day_change_percent: number | null;
}

export interface Position {
  ticker: string;
  quantity: number;
  avg_cost: number;
  current_price: number;
  market_value: number;
  unrealized_pnl: number;
  unrealized_pnl_percent: number;
  /** Share of positions_value, 0-1. */
  weight: number;
}

export interface Portfolio {
  cash_balance: number;
  positions_value: number;
  total_value: number;
  unrealized_pnl: number;
  unrealized_pnl_percent: number;
  positions: Position[];
}

export type Side = "buy" | "sell";

export interface Trade {
  id: string;
  ticker: string;
  side: Side;
  quantity: number;
  price: number;
  executed_at: string;
}

export interface Snapshot {
  total_value: number;
  recorded_at: string;
}

export interface ChatTrade {
  ticker: string;
  side: Side;
  quantity: number;
  price: number | null;
  status: "executed" | "failed";
  error: string | null;
}

export interface ChatWatchlistChange {
  ticker: string;
  action: "add" | "remove";
  status: "applied" | "failed";
  error: string | null;
}

export interface ChatResponse {
  message: string;
  trades: ChatTrade[];
  watchlist_changes: ChatWatchlistChange[];
}

export type ConnectionStatus = "connected" | "reconnecting" | "disconnected";
