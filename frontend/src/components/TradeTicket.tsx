import { useState } from "react";
import { api, errorText } from "@/core/api";
import { money, quantity as formatQuantity } from "@/core/format";
import type { Portfolio, Side } from "@/core/types";
import { usePrice } from "@/hooks/usePrices";
import { Panel } from "./Panel";

const NUMBER = /^(\d+\.?\d*|\.\d+)$/;

interface TradeTicketProps {
  ticker: string;
  onTickerChange: (ticker: string) => void;
  portfolio: Portfolio | null;
  onTraded: (portfolio: Portfolio) => void;
}

export function TradeTicket({ ticker, onTickerChange, portfolio, onTraded }: TradeTicketProps) {
  const [quantity, setQuantity] = useState("");
  const [pending, setPending] = useState<Side | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const symbol = ticker.trim().toUpperCase();
  const amount = NUMBER.test(quantity.trim()) ? Number(quantity) : 0;
  const live = usePrice(symbol);
  const held = portfolio?.positions.find((p) => p.ticker === symbol)?.quantity ?? 0;

  async function trade(side: Side) {
    if (!symbol) return setMessage({ text: "Enter a ticker to trade.", failed: true });
    if (!(amount > 0)) return setMessage({ text: "Enter a quantity above zero.", failed: true });
    setPending(side);
    setMessage(null);
    try {
      const { trade: filled, portfolio: updated } = await api.trade(symbol, amount, side);
      setMessage({
        text: `${side === "buy" ? "Bought" : "Sold"} ${formatQuantity(filled.quantity)} ${filled.ticker} at ${money(filled.price)}.`,
        failed: false,
      });
      setQuantity("");
      onTraded(updated);
    } catch (error) {
      setMessage({ text: errorText(error), failed: true });
    } finally {
      setPending(null);
    }
  }

  return (
    <Panel title="Trade" aside="Market order, fills instantly">
      <form className="px-3 pb-2" onSubmit={(e) => e.preventDefault()}>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">
            Ticker
            <input
              data-testid="trade-ticker"
              autoComplete="off"
              spellCheck={false}
              maxLength={10}
              value={ticker}
              onChange={(e) => onTickerChange(e.target.value.toUpperCase())}
              className="field mt-1 w-full text-[13px] font-semibold text-ink"
            />
          </label>
          <label className="text-xs text-muted">
            Quantity
            <input
              data-testid="trade-quantity"
              autoComplete="off"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="field mt-1 w-full text-right text-[13px] font-semibold text-ink"
            />
          </label>
        </div>
        <dl className="mt-2 flex justify-between text-xs text-muted">
          <div className="flex gap-1.5">
            <dt>You hold</dt>
            <dd className="text-ink">{formatQuantity(held)}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt>Estimated total</dt>
            <dd className="text-ink">{live && amount > 0 ? money(live.price * amount) : "\u2014"}</dd>
          </div>
        </dl>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="trade-buy"
            disabled={pending !== null}
            onClick={() => trade("buy")}
            className="button"
          >
            {pending === "buy" ? "Buying" : "Buy"}
          </button>
          <button
            type="button"
            data-testid="trade-sell"
            disabled={pending !== null}
            onClick={() => trade("sell")}
            className="button"
          >
            {pending === "sell" ? "Selling" : "Sell"}
          </button>
        </div>
        <p
          data-testid="trade-message"
          role="status"
          className={`mt-2 min-h-[34px] text-xs ${message?.failed ? "text-down" : "text-ink"}`}
        >
          {message?.text}
        </p>
      </form>
    </Panel>
  );
}
