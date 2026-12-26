import { price, quantity, signedMoney, signedPercent, tone, toneClass } from "@/core/format";
import type { Portfolio } from "@/core/types";
import { useLivePortfolio } from "@/hooks/useLivePortfolio";
import type { Resource } from "@/hooks/useResource";
import { FlashPrice } from "./FlashPrice";
import { Loaded, Notice, Panel } from "./Panel";

const COLUMNS = ["Quantity", "Average cost", "Price", "Value", "Unrealized P&L", "Change"];

interface PositionsTableProps {
  portfolio: Resource<Portfolio>;
  selected: string | null;
  onSelect: (ticker: string) => void;
}

export function PositionsTable({ portfolio, selected, onSelect }: PositionsTableProps) {
  return (
    <Panel title="Positions">
      <div data-testid="positions-table" className="flex min-h-0 flex-1 flex-col overflow-auto">
        <Loaded resource={portfolio} name="your positions">
          {(data) =>
            data.positions.length ? (
              <Rows portfolio={data} selected={selected} onSelect={onSelect} />
            ) : (
              <Notice>No open positions. Place a trade or ask the assistant to buy something.</Notice>
            )
          }
        </Loaded>
      </div>
    </Panel>
  );
}

interface RowsProps {
  portfolio: Portfolio;
  selected: string | null;
  onSelect: (ticker: string) => void;
}

function Rows({ portfolio, selected, onSelect }: RowsProps) {
  const { positions } = useLivePortfolio(portfolio);
  return (
    <table className="w-full min-w-[560px] table-fixed text-right">
      <thead className="sticky top-0 z-10 bg-panel text-xs text-muted">
        <tr>
          <th scope="col" className="pb-1 pl-3 text-left font-normal">
            Ticker
          </th>
          {COLUMNS.map((name) => (
            <th
              key={name}
              scope="col"
              className={`pb-1 pr-3 font-normal whitespace-nowrap ${name === "Unrealized P&L" ? "w-[17%]" : ""}`}
            >
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {positions.map((p) => (
          <tr
            key={p.ticker}
            data-testid={`position-row-${p.ticker}`}
            onClick={() => onSelect(p.ticker)}
            className={`h-8 cursor-pointer border-t border-line ${p.ticker === selected ? "bg-raised" : "hover:bg-raised/60"}`}
          >
            <td
              className={`border-l-[3px] pl-[9px] text-left ${p.ticker === selected ? "border-l-focus" : "border-l-transparent"}`}
            >
              <button type="button" aria-label={`Show ${p.ticker} chart`} className="h-7 w-full text-left font-bold">
                {p.ticker}
              </button>
            </td>
            <td className="pr-3" data-testid={`position-quantity-${p.ticker}`}>
              {quantity(p.quantity)}
            </td>
            <td className="pr-3">{price(p.avg_cost)}</td>
            <td className="pr-3">
              <FlashPrice value={p.current_price} className="-mr-1 px-1 py-0.5" />
            </td>
            <td className="pr-3">{price(p.market_value)}</td>
            <td className={`pr-3 font-semibold ${toneClass[tone(p.unrealized_pnl)]}`}>
              {signedMoney(p.unrealized_pnl)}
            </td>
            <td className={`pr-3 ${toneClass[tone(p.unrealized_pnl_percent)]}`}>
              {signedPercent(p.unrealized_pnl_percent)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
