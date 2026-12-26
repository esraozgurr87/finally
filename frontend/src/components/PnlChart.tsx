import { useMemo } from "react";
import { money, signedMoney, signedPercent, tone, toneClass } from "@/core/format";
import { revalue, STARTING_CASH } from "@/core/portfolio";
import type { Prices } from "@/core/priceStore";
import type { Point } from "@/core/series";
import type { Portfolio, Snapshot } from "@/core/types";
import { useLivePortfolio } from "@/hooks/useLivePortfolio";
import { usePrices } from "@/hooks/usePrices";
import type { Resource } from "@/hooks/useResource";
import { AreaChart } from "./AreaChart";
import { Loaded, Notice, Panel } from "./Panel";

/** Seconds. */
const SHORT_SPAN = 600;

/** Snapshots as chart points, ending at the live portfolio value. */
export function valuePoints(history: Snapshot[], portfolio: Portfolio | null, prices: Prices): Point[] {
  const points: Point[] = [];
  const add = (time: number, value: number) => {
    const last = points.at(-1);
    if (last && time < last.time) return;
    if (last?.time === time) last.value = value;
    else points.push({ time, value });
  };
  for (const snapshot of history) {
    add(Math.floor(Date.parse(snapshot.recorded_at) / 1000), snapshot.total_value);
  }
  const times = Object.values(prices).map((p) => p.timestamp);
  if (portfolio && times.length) {
    add(Math.floor(Math.max(...times)), revalue(portfolio, prices).total_value);
  }
  return points;
}

interface PnlChartProps {
  history: Resource<Snapshot[]>;
  portfolio: Portfolio | null;
}

export function PnlChart({ history, portfolio }: PnlChartProps) {
  const prices = usePrices();
  const points = useMemo(() => valuePoints(history.data ?? [], portfolio, prices), [history.data, portfolio, prices]);
  const latest = points.at(-1);
  return (
    <Panel title="Portfolio value" aside={portfolio && <SinceStart portfolio={portfolio} />}>
      <div data-testid="pnl-chart" data-points={history.data?.length ?? 0} className="flex min-h-0 flex-1 flex-col">
        <Loaded resource={history} name="your portfolio history">
          {() =>
            points.length > 1 ? (
              <div
                role="img"
                aria-label={`Portfolio value over time, latest ${money(latest!.value)}`}
                className="relative min-h-0 flex-1"
              >
                <AreaChart points={points} color="#209dd7" seconds={latest!.time - points[0].time < SHORT_SPAN} />
              </div>
            ) : (
              <Notice>Your portfolio value is recorded every 30 seconds and after each trade.</Notice>
            )
          }
        </Loaded>
      </div>
    </Panel>
  );
}

function SinceStart({ portfolio }: { portfolio: Portfolio }) {
  const gain = useLivePortfolio(portfolio).total_value - STARTING_CASH;
  return (
    <>
      <span className={`font-semibold ${toneClass[tone(gain)]}`}>
        {signedMoney(gain)} ({signedPercent((gain / STARTING_CASH) * 100)})
      </span>{" "}
      since {money(STARTING_CASH).replace(".00", "")} start
    </>
  );
}
