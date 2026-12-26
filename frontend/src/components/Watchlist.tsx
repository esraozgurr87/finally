import { type FormEvent, useState } from "react";
import { api, ApiError, errorText } from "@/core/api";
import { signedPercent, tone, toneClass } from "@/core/format";
import type { WatchlistItem } from "@/core/types";
import { usePrice } from "@/hooks/usePrices";
import type { Resource } from "@/hooks/useResource";
import { FlashPrice } from "./FlashPrice";
import { Loaded, Notice, Panel } from "./Panel";
import { Sparkline } from "./Sparkline";

interface WatchlistProps {
  watchlist: Resource<WatchlistItem[]>;
  selected: string | null;
  onSelect: (ticker: string) => void;
}

interface Message {
  text: string;
  failed: boolean;
}

export function Watchlist({ watchlist, selected, onSelect }: WatchlistProps) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<Message | null>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    const ticker = draft.trim().toUpperCase();
    if (adding) return;
    if (!ticker) {
      setMessage({ text: "Enter a ticker to add, such as PYPL.", failed: true });
      return;
    }
    setAdding(true);
    try {
      const result = await api.addTicker(ticker);
      setDraft("");
      setMessage({
        text: result.added ? `Added ${result.ticker}.` : `${result.ticker} is already on your watchlist.`,
        failed: false,
      });
      await watchlist.refresh();
    } catch (error) {
      setMessage({ text: errorText(error), failed: true });
    } finally {
      setAdding(false);
    }
  }

  async function remove(ticker: string) {
    setRemoving((set) => new Set(set).add(ticker));
    try {
      await api.removeTicker(ticker);
      setMessage({ text: `Removed ${ticker}.`, failed: false });
      await watchlist.refresh();
    } catch (error) {
      setMessage({ text: errorText(error), failed: true });
      if (error instanceof ApiError && error.status === 404) await watchlist.refresh();
    } finally {
      setRemoving((set) => new Set([...set].filter((t) => t !== ticker)));
    }
  }

  return (
    <Panel title="Watchlist" className="flex-1 max-[899px]:min-h-[300px]">
      <div data-testid="watchlist" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <Loaded resource={watchlist} name="your watchlist">
          {(items) =>
            items.length === 0 ? (
              <Notice>Your watchlist is empty. Add a ticker below to stream its price.</Notice>
            ) : (
              <table className="w-full table-fixed">
                <thead className="sticky top-0 z-10 bg-panel text-xs text-muted">
                  <tr>
                    <th scope="col" className="w-[70px] pb-1 pl-3 text-left font-normal">
                      Ticker
                    </th>
                    <th scope="col" className="pb-1 text-left font-normal">
                      Trend
                    </th>
                    <th scope="col" className="w-[70px] pb-1 pr-1 text-right font-normal">
                      Price
                    </th>
                    <th scope="col" className="w-[58px] pb-1 text-right font-normal">
                      Day
                    </th>
                    <th scope="col" className="w-7">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <Row
                      key={item.ticker}
                      item={item}
                      selected={item.ticker === selected}
                      removing={removing.has(item.ticker)}
                      onSelect={onSelect}
                      onRemove={remove}
                    />
                  ))}
                </tbody>
              </table>
            )
          }
        </Loaded>
      </div>
      <form onSubmit={add} className="shrink-0 border-t border-line px-3 pb-1.5 pt-2">
        <div className="flex gap-2">
          <input
            data-testid="watchlist-add-input"
            aria-label="Ticker to add to the watchlist"
            placeholder="Add a ticker"
            autoComplete="off"
            spellCheck={false}
            maxLength={10}
            value={draft}
            onChange={(e) => setDraft(e.target.value.toUpperCase())}
            className="field flex-1"
          />
          <button type="submit" data-testid="watchlist-add-button" disabled={adding} className="button">
            Add
          </button>
        </div>
        <p
          role="status"
          title={message?.text}
          className={`mt-1 h-[18px] truncate text-xs ${message?.failed ? "text-down" : "text-muted"}`}
        >
          {message?.text}
        </p>
      </form>
    </Panel>
  );
}

interface RowProps {
  item: WatchlistItem;
  selected: boolean;
  removing: boolean;
  onSelect: (ticker: string) => void;
  onRemove: (ticker: string) => void;
}

function Row({ item, selected, removing, onSelect, onRemove }: RowProps) {
  const { ticker } = item;
  const live = usePrice(ticker) ?? item;
  const day = live.day_change_percent;
  return (
    <tr
      data-testid={`watchlist-row-${ticker}`}
      onClick={() => onSelect(ticker)}
      className={`watch-row cursor-pointer border-t border-line ${selected ? "bg-raised" : "hover:bg-raised/60"} ${removing ? "opacity-40" : ""}`}
    >
      <td className={`border-l-[3px] pl-[9px] ${selected ? "border-l-focus" : "border-l-transparent"}`}>
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`Show ${ticker} chart`}
          title={ticker}
          className="block h-7 w-full truncate pr-1 text-left font-bold"
        >
          {ticker}
        </button>
      </td>
      <td>
        <Sparkline ticker={ticker} selected={selected} />
      </td>
      <td className="text-right">
        <FlashPrice value={live.price} testId={`watchlist-price-${ticker}`} className="px-1 py-0.5 font-semibold" />
      </td>
      <td className={`text-right text-xs ${toneClass[tone(day)]}`}>{day === null ? "\u2014" : signedPercent(day)}</td>
      <td className="text-right">
        <button
          type="button"
          data-testid={`watchlist-remove-${ticker}`}
          aria-label={`Remove ${ticker} from the watchlist`}
          disabled={removing}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(ticker);
          }}
          className="size-7 text-base leading-none text-muted hover:text-ink"
        >
          &times;
        </button>
      </td>
    </tr>
  );
}
