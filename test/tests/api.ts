import { expect, type APIRequestContext } from "@playwright/test";

export interface Position {
  ticker: string;
  quantity: number;
  avg_cost: number;
  current_price: number;
  market_value: number;
  unrealized_pnl: number;
  unrealized_pnl_percent: number;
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
export interface TradeReply {
  trade: { id: string; ticker: string; side: string; quantity: number; price: number; executed_at: string };
  portfolio: Portfolio;
}

/** Direct access to the backend, for setting up and checking state. */
export class Api {
  constructor(readonly request: APIRequestContext) {}

  async portfolio(): Promise<Portfolio> {
    return this.json("/api/portfolio");
  }

  async watchlist(): Promise<{ ticker: string; price: number | null }[]> {
    return this.json("/api/watchlist");
  }

  async watched(): Promise<string[]> {
    return (await this.watchlist()).map((row) => row.ticker);
  }

  async history(): Promise<{ total_value: number; recorded_at: string }[]> {
    return this.json("/api/portfolio/history");
  }

  async position(ticker: string): Promise<Position | undefined> {
    return (await this.portfolio()).positions.find((p) => p.ticker === ticker);
  }

  async price(ticker: string): Promise<number> {
    const price = (await this.watchlist()).find((row) => row.ticker === ticker)?.price;
    if (!price) throw new Error(`${ticker} has no price`);
    return price;
  }

  /** Unchecked, for tests that expect an error. */
  postTrade(ticker: string, side: string, quantity: unknown) {
    return this.request.post("/api/portfolio/trade", { data: { ticker, side, quantity } });
  }

  async trade(ticker: string, side: string, quantity: number): Promise<TradeReply> {
    const response = await this.postTrade(ticker, side, quantity);
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }

  async watch(ticker: string) {
    const response = await this.request.post("/api/watchlist", { data: { ticker } });
    expect(response.ok(), await response.text()).toBe(true);
  }

  async unwatch(ticker: string) {
    const response = await this.request.delete(`/api/watchlist/${ticker}`);
    expect([200, 404]).toContain(response.status());
  }

  /** Trades whatever is needed to own exactly `quantity` shares. */
  async hold(ticker: string, quantity: number) {
    const change = quantity - ((await this.position(ticker))?.quantity ?? 0);
    if (Math.abs(change) > 1e-9) await this.trade(ticker, change > 0 ? "buy" : "sell", Math.abs(change));
  }

  private async json(path: string) {
    const response = await this.request.get(path);
    expect(response.status(), `GET ${path}`).toBe(200);
    return response.json();
  }
}
