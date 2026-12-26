import { append, emptySeries, type Series } from "./series";
import type { PriceUpdate } from "./types";

export const CHART_POINTS = 1800;
export const SPARK_POINTS = 90;

export type Prices = Readonly<Record<string, PriceUpdate>>;

const EMPTY: Series = emptySeries();

/**
 * Latest prices and since-page-load history, outside React so that a tick only
 * re-renders the components that read the tickers that moved.
 */
export class PriceStore {
  private prices: Prices = {};
  private chart = new Map<string, Series>();
  private spark = new Map<string, Series>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getPrices = () => this.prices;
  getPrice = (ticker: string): PriceUpdate | undefined => this.prices[ticker];
  getChart = (ticker: string) => this.chart.get(ticker) ?? EMPTY;
  getSpark = (ticker: string) => this.spark.get(ticker) ?? EMPTY;

  /** Applies one SSE event, which always carries every tracked ticker. */
  ingest(event: Record<string, PriceUpdate>) {
    const next: Record<string, PriceUpdate> = {};
    let changed = Object.keys(event).length !== Object.keys(this.prices).length;
    for (const [ticker, update] of Object.entries(event)) {
      const current = this.prices[ticker];
      if (current && current.timestamp === update.timestamp && current.price === update.price) {
        next[ticker] = current;
        continue;
      }
      changed = true;
      next[ticker] = update;
      this.chart.set(ticker, append(this.getChart(ticker), update.timestamp, update.price, CHART_POINTS));
      this.spark.set(ticker, append(this.getSpark(ticker), update.timestamp, update.price, SPARK_POINTS));
    }
    if (!changed) return;
    this.prices = next;
    this.listeners.forEach((listener) => listener());
  }
}
