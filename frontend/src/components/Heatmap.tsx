import { useRef, useState } from "react";
import { money, signedMoney, signedPercent, tone } from "@/core/format";
import { squarify } from "@/core/treemap";
import type { Portfolio, Position } from "@/core/types";
import { useLivePortfolio } from "@/hooks/useLivePortfolio";
import type { Resource } from "@/hooks/useResource";
import { useSize } from "@/hooks/useSize";
import { Loaded, Notice, Panel } from "./Panel";

const NEUTRAL = "#333e4c";
const GAIN = "#177a57";
const LOSS = "#bd3d38";
/** P&L percent at which the color is strongest. */
const FULL_SCALE = 3;
const GAP = 2;

/** Gray at zero, then green or red that deepens with the size of the move. */
export function tileColor(pnl: number, percent: number): string {
  const kind = tone(pnl);
  if (kind === "flat") return NEUTRAL;
  const strength = Math.round(45 + 55 * Math.min(Math.abs(percent) / FULL_SCALE, 1));
  return `color-mix(in oklab, ${kind === "gain" ? GAIN : LOSS} ${strength}%, ${NEUTRAL})`;
}

const describe = (p: Position) =>
  `${p.ticker} ${money(p.market_value)}, ${(p.weight * 100).toFixed(1)}% of holdings, P&L ${signedMoney(p.unrealized_pnl)} (${signedPercent(p.unrealized_pnl_percent)})`;

const summarize = (p: Position) =>
  `${p.ticker} ${signedPercent(p.unrealized_pnl_percent)}, ${money(p.market_value)}, ${(p.weight * 100).toFixed(1)}% weight`;

interface HeatmapProps {
  portfolio: Resource<Portfolio>;
  onSelect: (ticker: string) => void;
}

export function Heatmap({ portfolio, onSelect }: HeatmapProps) {
  const [active, setActive] = useState<string | null>(null);
  const held = portfolio.data?.positions.some((p) => p.ticker === active);
  return (
    <Panel
      title="Holdings map"
      aside={active && held ? <Readout portfolio={portfolio.data!} ticker={active} /> : <Scale />}
    >
      <div data-testid="portfolio-heatmap" className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <Loaded resource={portfolio} name="your holdings">
          {(data) =>
            data.positions.length ? (
              <Tiles portfolio={data} onSelect={onSelect} onActive={setActive} />
            ) : (
              <Notice>No holdings yet. Each position you buy appears here, sized by value.</Notice>
            )
          }
        </Loaded>
      </div>
    </Panel>
  );
}

function Scale() {
  return (
    <span className="flex items-center gap-1.5">
      P&amp;L &minus;{FULL_SCALE}%
      <span
        aria-hidden="true"
        className="h-2 w-20 rounded-[2px]"
        style={{ background: `linear-gradient(to right in oklab, ${LOSS}, ${NEUTRAL}, ${GAIN})` }}
      />
      +{FULL_SCALE}%
    </span>
  );
}

function Readout({ portfolio, ticker }: { portfolio: Portfolio; ticker: string }) {
  const position = useLivePortfolio(portfolio).positions.find((p) => p.ticker === ticker)!;
  return <span className="text-ink">{summarize(position)}</span>;
}

interface TilesProps {
  portfolio: Portfolio;
  onSelect: (ticker: string) => void;
  onActive: (ticker: string | null) => void;
}

function Tiles({ portfolio, onSelect, onActive }: TilesProps) {
  const box = useRef<HTMLDivElement>(null);
  const { width, height } = useSize(box);
  // Ordered by cost, which only trades change, so tiles never swap places on a tick.
  const positions = [...useLivePortfolio(portfolio).positions].sort(
    (a, b) => b.quantity * b.avg_cost - a.quantity * a.avg_cost,
  );
  const rects = squarify(
    positions.map((p) => p.market_value),
    width,
    height,
  );

  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
      {rects.map((rect, i) => {
        const position = positions[i];
        const { ticker, unrealized_pnl, unrealized_pnl_percent } = position;
        const roomy = rect.width > 58 && rect.height > 42;
        const fits = rect.width > 14 + 9 * ticker.length && rect.height > 22;
        return (
          <button
            key={ticker}
            type="button"
            data-testid={`heatmap-tile-${ticker}`}
            data-pnl={tone(unrealized_pnl)}
            aria-label={describe(position)}
            onClick={() => onSelect(ticker)}
            onPointerEnter={() => onActive(ticker)}
            onPointerLeave={() => onActive(null)}
            onFocus={() => onActive(ticker)}
            onBlur={() => onActive(null)}
            className="absolute flex flex-col items-center justify-center rounded-[2px] text-white hover:brightness-125"
            style={{
              left: rect.x,
              top: rect.y,
              width: Math.max(rect.width - GAP, 1),
              height: Math.max(rect.height - GAP, 1),
              background: tileColor(unrealized_pnl, unrealized_pnl_percent),
            }}
          >
            {fits && <span className="font-bold">{ticker}</span>}
            {roomy && <span className="text-xs">{signedPercent(unrealized_pnl_percent)}</span>}
          </button>
        );
      })}
    </div>
  );
}
