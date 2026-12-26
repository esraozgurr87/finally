import { afterEach, describe, expect, it, vi } from "vitest";
import { tileColor } from "@/components/Heatmap";
import { valuePoints } from "@/components/PnlChart";
import { signedMoney, signedPercent, tone } from "@/core/format";
import { revalue } from "@/core/portfolio";
import { CHART_POINTS, PriceStore, SPARK_POINTS } from "@/core/priceStore";
import { append, emptySeries } from "@/core/series";
import { openPriceStream } from "@/core/stream";
import { squarify } from "@/core/treemap";
import { FakeEventSource, portfolio, position, update } from "./fakes";

describe("format", () => {
  it("signs amounts and treats sub-cent amounts as flat", () => {
    expect(signedMoney(1234.5)).toBe("+$1,234.50");
    expect(signedMoney(-2)).toBe("\u2212$2.00");
    expect(signedMoney(-0.001)).toBe("$0.00");
    expect(signedPercent(-1.236)).toBe("\u22121.24%");
    expect([tone(0.004), tone(1), tone(-1), tone(null)]).toEqual(["flat", "gain", "loss", "flat"]);
  });
});

describe("revalue", () => {
  it("recomputes totals, P&L and weights from live prices", () => {
    const live = revalue(portfolio(1000, [position("AAPL", 10, 100), position("MSFT", 5, 200)]), {
      AAPL: update("AAPL", 130, 1),
      MSFT: update("MSFT", 180, 1),
    });
    expect(live).toMatchObject({
      positions_value: 2200,
      total_value: 3200,
      unrealized_pnl: 200,
      unrealized_pnl_percent: 10,
    });
    expect(live.positions[0]).toMatchObject({ market_value: 1300, unrealized_pnl: 300, unrealized_pnl_percent: 30 });
    expect(live.positions[1].weight).toBeCloseTo(900 / 2200);
  });

  it("keeps the fetched price of a holding with no live price, and handles no holdings", () => {
    expect(revalue(portfolio(0, [position("AAPL", 2, 50)]), {}).total_value).toBe(100);
    expect(revalue(portfolio(500), {})).toMatchObject({ total_value: 500, unrealized_pnl_percent: 0 });
  });
});

describe("price history", () => {
  it("keeps one point per second and ignores late prices", () => {
    let series = emptySeries();
    for (const [time, value] of [
      [10.1, 1],
      [10.6, 2],
      [11.2, 3],
      [9, 99],
    ])
      series = append(series, time, value, 100);
    expect(series.points).toEqual([
      { time: 10, value: 2 },
      { time: 11, value: 3 },
    ]);
  });

  it("stays bounded while still spanning everything since page load", () => {
    const store = new PriceStore();
    for (let t = 0; t < 10_000; t++) store.ingest({ AAPL: update("AAPL", t, t) });
    for (const [series, max] of [
      [store.getChart("AAPL"), CHART_POINTS],
      [store.getSpark("AAPL"), SPARK_POINTS],
    ] as const) {
      expect(series.points.length).toBeLessThanOrEqual(max);
      expect(series.points.length).toBeGreaterThan(max / 2);
      expect(series.points[0].time).toBe(0);
      expect(series.points.at(-1)!.value).toBe(9999);
      const gaps = new Set(series.points.slice(1).map((p, i) => p.time - series.points[i].time));
      expect([...gaps]).toEqual([series.step]);
    }
  });

  it("notifies only when something changed", () => {
    const store = new PriceStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.ingest({ AAPL: update("AAPL", 1, 1) });
    store.ingest({ AAPL: update("AAPL", 1, 1) });
    expect(listener).toHaveBeenCalledTimes(1);
    store.ingest({});
    expect(store.getPrice("AAPL")).toBeUndefined();
  });
});

describe("treemap", () => {
  it("fills the space in proportion to the values without overflowing", () => {
    const values = [500, 300, 120, 60, 20];
    const rects = squarify(values, 400, 200);
    rects.forEach((r, i) => {
      expect(r.width * r.height).toBeCloseTo((values[i] / 1000) * 80_000);
      expect(r.x + r.width).toBeLessThanOrEqual(400.001);
      expect(r.y + r.height).toBeLessThanOrEqual(200.001);
    });
    expect(squarify([], 400, 200)).toEqual([]);
  });

  it("colors by the sign and size of the P&L", () => {
    expect(tileColor(0, 0)).not.toContain("color-mix");
    expect(tileColor(5, 1)).not.toBe(tileColor(-5, -1));
    expect(tileColor(5, 1)).not.toBe(tileColor(5, 3));
    expect(tileColor(5, 3)).toBe(tileColor(5, 30));
  });
});

describe("portfolio value points", () => {
  it("merges snapshots in the same second and ends at the live value", () => {
    const history = [
      { total_value: 10000, recorded_at: "2026-01-01T00:00:00.100+00:00" },
      { total_value: 10001, recorded_at: "2026-01-01T00:00:00.900+00:00" },
    ];
    const start = Date.parse("2026-01-01T00:00:00Z") / 1000;
    const prices = { AAPL: update("AAPL", 110, start + 5) };
    expect(valuePoints(history, portfolio(0, [position("AAPL", 1, 100)]), prices)).toEqual([
      { time: start, value: 10001 },
      { time: start + 5, value: 110 },
    ]);
  });
});

describe("price stream", () => {
  let close: () => void;
  afterEach(() => close());

  it("reports each connection state and reopens after a permanent close", () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const onPrices = vi.fn();
    close = openPriceStream({ onPrices, onStatus });

    FakeEventSource.latest.open();
    expect(onStatus).toHaveBeenLastCalledWith("connected");
    FakeEventSource.latest.fail(FakeEventSource.CONNECTING);
    expect(onStatus).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);

    FakeEventSource.latest.fail(FakeEventSource.CLOSED);
    expect(onStatus).toHaveBeenLastCalledWith("disconnected");
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(2);

    FakeEventSource.latest.fail(FakeEventSource.CLOSED);
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(3);
    FakeEventSource.latest.open();
    expect(onStatus).toHaveBeenLastCalledWith("connected");
    FakeEventSource.latest.send(update("AAPL", 1, 1));
    expect(onPrices).toHaveBeenCalledTimes(1);
  });

  it("does not reopen once closed by the app", () => {
    vi.useFakeTimers();
    close = openPriceStream({ onPrices: vi.fn(), onStatus: vi.fn() });
    FakeEventSource.latest.fail(FakeEventSource.CLOSED);
    close();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
