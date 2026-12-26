import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { price as formatPrice, signedMoney, signedPercent, tone, toneClass } from "@/core/format";
import type { Point } from "@/core/series";
import type { WatchlistItem } from "@/core/types";
import { usePrice, usePriceStore } from "@/hooks/usePrices";
import { AreaChart } from "./AreaChart";
import { FlashPrice } from "./FlashPrice";
import { Notice } from "./Panel";

const RANGES = [
  { label: "1 min", seconds: 60 },
  { label: "5 min", seconds: 300 },
  { label: "All", seconds: Infinity },
];

const within = (points: Point[], seconds: number) => {
  const end = points.at(-1)?.time ?? 0;
  return seconds === Infinity ? points : points.filter((p) => p.time > end - seconds);
};

interface MainChartProps {
  ticker: string | null;
  /** The ticker's watchlist row, for a price before the stream supplies one. */
  fallback?: WatchlistItem;
}

export function MainChart({ ticker, fallback }: MainChartProps) {
  return (
    <section
      aria-label="Price chart"
      data-testid="main-chart"
      data-ticker={ticker ?? ""}
      className="flex min-h-0 min-w-0 flex-col bg-panel"
    >
      {ticker ? (
        <TickerChart key={ticker} ticker={ticker} fallback={fallback} />
      ) : (
        <Notice>Choose a ticker in the watchlist to see its chart.</Notice>
      )}
    </section>
  );
}

function TickerChart({ ticker, fallback }: { ticker: string; fallback?: WatchlistItem }) {
  const store = usePriceStore();
  const getChart = useCallback(() => store.getChart(ticker), [store, ticker]);
  const { points: all } = useSyncExternalStore(store.subscribe, getChart, getChart);
  const live = usePrice(ticker) ?? fallback;
  const [range, setRange] = useState(Infinity);
  const points = useMemo(() => within(all, range), [all, range]);

  const { low, high } = useMemo(() => {
    const values = points.map((p) => p.value);
    return { low: Math.min(...values), high: Math.max(...values) };
  }, [points]);
  const change = live?.day_change ?? null;
  const percent = live?.day_change_percent ?? null;
  const drawn = points.length > 1;

  return (
    <>
      <header className="shrink-0 px-3 pt-2">
        <div className="flex flex-wrap items-center gap-x-5">
          <h2 className="text-2xl font-extrabold tracking-tight [font-stretch:115%]">{ticker}</h2>
          <FlashPrice value={live?.price ?? null} className="min-w-[88px] px-1 text-right text-2xl font-semibold" />
          <span className={`min-w-[160px] text-[15px] font-semibold ${toneClass[tone(percent)]}`}>
            {change === null || percent === null
              ? "No daily change yet"
              : `${signedMoney(change)} (${signedPercent(percent)}) today`}
          </span>
        </div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-5">
          <dl className="flex gap-4 text-xs text-muted">
            <Stat label="Previous close" value={live?.previous_close ?? null} />
            <Stat label="Low" value={points.length ? low : null} />
            <Stat label="High" value={points.length ? high : null} />
          </dl>
          <div role="group" aria-label="Chart range" className="flex">
            {RANGES.map(({ label, seconds }) => (
              <button
                key={label}
                type="button"
                aria-pressed={range === seconds}
                onClick={() => setRange(seconds)}
                className={`h-7 border-b-2 px-2 text-xs font-semibold ${range === seconds ? "border-focus text-ink" : "border-transparent text-muted hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <div
        role="img"
        aria-label={
          drawn
            ? `${ticker} price line, low ${formatPrice(low)}, high ${formatPrice(high)}, latest ${formatPrice(points.at(-1)!.value)}`
            : `${ticker} price line, waiting for data`
        }
        className="relative min-h-0 flex-1"
      >
        <AreaChart points={points} color="#ecad0a" attribution seconds />
        {!drawn && (
          <div className="absolute inset-0 z-10 bg-panel">
            <Notice>The chart fills in as {ticker} prices arrive.</Notice>
          </div>
        )}
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex gap-1.5">
      <dt>{label}</dt>
      <dd className="min-w-[38px] text-ink">{value === null ? "\u2014" : formatPrice(value)}</dd>
    </div>
  );
}
