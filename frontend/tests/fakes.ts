import { vi } from "vitest";
import type { Portfolio, Position, PriceUpdate, WatchlistItem } from "@/core/types";

export class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  static get latest() {
    return FakeEventSource.instances.at(-1)!;
  }

  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  open() {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  fail(readyState: number) {
    this.readyState = readyState;
    this.onerror?.();
  }
  send(...updates: PriceUpdate[]) {
    this.onmessage?.({ data: JSON.stringify(Object.fromEntries(updates.map((u) => [u.ticker, u]))) });
  }
}

export function update(ticker: string, price: number, timestamp: number, previousClose = 100): PriceUpdate {
  return {
    ticker,
    price,
    previous_price: price,
    timestamp,
    change: 0,
    change_percent: 0,
    direction: "flat",
    previous_close: previousClose,
    day_change: price - previousClose,
    day_change_percent: ((price - previousClose) / previousClose) * 100,
  };
}

export function watched(ticker: string, price: number | null = 100): WatchlistItem {
  const known = price === null ? null : 0;
  return {
    ticker,
    added_at: "2026-01-01T00:00:00+00:00",
    price,
    previous_price: price,
    change: known,
    change_percent: known,
    direction: price === null ? null : "flat",
    previous_close: price,
    day_change: known,
    day_change_percent: known,
  };
}

export function position(ticker: string, quantity: number, avgCost: number): Position {
  return {
    ticker,
    quantity,
    avg_cost: avgCost,
    current_price: avgCost,
    market_value: quantity * avgCost,
    unrealized_pnl: 0,
    unrealized_pnl_percent: 0,
    weight: 0,
  };
}

export function portfolio(cash: number, positions: Position[] = []): Portfolio {
  const value = positions.reduce((sum, p) => sum + p.market_value, 0);
  return {
    cash_balance: cash,
    positions_value: value,
    total_value: cash + value,
    unrealized_pnl: 0,
    unrealized_pnl_percent: 0,
    positions,
  };
}

type Handler = (body: unknown) => unknown;

/** Any value, or a function of the request body. Use `failure` for an error status. */
export type Routes = Record<string, unknown>;

export const failure = (status: number, detail: string) => new Response(JSON.stringify({ detail }), { status });

/** Stubs fetch with "METHOD /path" routes, which a test may change as it goes. */
export function stubApi(routes: Routes = {}) {
  const table: Routes = {
    "GET /api/portfolio": portfolio(10000),
    "GET /api/portfolio/history": [],
    "GET /api/watchlist": [watched("AAPL"), watched("MSFT")],
    ...routes,
  };
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const route = table[`${init?.method ?? "GET"} ${path}`];
    if (route === undefined) return failure(404, `No stub for ${path}`);
    const result =
      typeof route === "function" ? await (route as Handler)(init?.body && JSON.parse(String(init.body))) : route;
    return result instanceof Response ? result.clone() : new Response(JSON.stringify(result));
  });
  vi.stubGlobal("fetch", fetch);
  const calls = (key: string) =>
    fetch.mock.calls.filter(([path, init]) => `${init?.method ?? "GET"} ${path}` === key).length;
  return { routes: table, calls };
}
