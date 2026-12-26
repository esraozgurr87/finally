"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/core/api";
import { PriceStore } from "@/core/priceStore";
import type { Portfolio } from "@/core/types";
import { useChat } from "@/hooks/useChat";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { PriceStoreContext, usePriceStream } from "@/hooks/usePrices";
import { useResource } from "@/hooks/useResource";
import { ChatPanel } from "./ChatPanel";
import { Header } from "./Header";
import { Heatmap } from "./Heatmap";
import { MainChart } from "./MainChart";
import { Retry } from "./Panel";
import { PnlChart } from "./PnlChart";
import { PositionsTable } from "./PositionsTable";
import { TradeTicket } from "./TradeTicket";
import { Watchlist } from "./Watchlist";

const REFRESH_MS = 15_000;

export function Workstation() {
  const [store] = useState(() => new PriceStore());
  const status = usePriceStream(store);

  const portfolio = useResource(api.portfolio);
  const history = useResource(api.history);
  const watchlist = useResource(api.watchlist);
  const { refresh: refreshPortfolio, set: setPortfolio } = portfolio;
  const { refresh: refreshHistory } = history;
  const { refresh: refreshWatchlist } = watchlist;
  const refreshAll = useCallback(() => {
    void refreshPortfolio();
    void refreshHistory();
    void refreshWatchlist();
  }, [refreshPortfolio, refreshHistory, refreshWatchlist]);

  // Runs on load, whenever the connection changes, and on a timer after that.
  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, REFRESH_MS);
    return () => clearInterval(timer);
  }, [status, refreshAll]);

  const onTraded = useCallback(
    (next: Portfolio) => {
      setPortfolio(next);
      void refreshHistory();
      void refreshWatchlist();
    },
    [setPortfolio, refreshHistory, refreshWatchlist],
  );

  // First-load failures are shown inside their panels instead.
  const staleError = [portfolio, history, watchlist].find((r) => r.data && r.error)?.error;

  // Until the user picks a ticker, the first one on the watchlist is shown.
  const [picked, setPicked] = useState<string | null>(null);
  const [typedTicker, setTypedTicker] = useState<string | null>(null);
  const known =
    picked !== null &&
    (!watchlist.data ||
      watchlist.data.some((w) => w.ticker === picked) ||
      portfolio.data?.positions.some((p) => p.ticker === picked));
  const selected = known ? picked : (watchlist.data?.[0]?.ticker ?? portfolio.data?.positions[0]?.ticker ?? null);
  const select = useCallback((ticker: string) => {
    setPicked(ticker);
    setTypedTicker(null);
  }, []);

  const chat = useChat(refreshAll);
  const docked = useMediaQuery("(min-width: 1200px)");
  const [chatChoice, setChatChoice] = useState<boolean | null>(null);
  const chatOpen = chatChoice ?? docked;
  const chatInput = useRef<HTMLTextAreaElement>(null);
  const chatToggle = useRef<HTMLButtonElement>(null);

  function toggleChat() {
    setChatChoice(!chatOpen);
    if (!chatOpen) requestAnimationFrame(() => chatInput.current?.focus());
  }

  function closeChat() {
    setChatChoice(false);
    chatToggle.current?.focus();
  }

  return (
    <PriceStoreContext value={store}>
      <div className="shell">
        <Header
          portfolio={portfolio.data}
          status={status}
          chatOpen={chatOpen}
          onToggleChat={toggleChat}
          toggleRef={chatToggle}
        />
        <div role="alert">
          {staleError && (
            <p className="border-b border-line border-l-[3px] border-l-down bg-raised px-3 py-1">
              These figures may be out of date. {staleError} <Retry onClick={refreshAll} />
            </p>
          )}
        </div>
        <main className="workspace" data-chat={chatOpen ? "open" : "closed"}>
          <div className="left">
            <Watchlist watchlist={watchlist} selected={selected} onSelect={select} />
            <TradeTicket
              ticker={typedTicker ?? selected ?? ""}
              onTickerChange={setTypedTicker}
              portfolio={portfolio.data}
              onTraded={onTraded}
            />
          </div>
          <div className="center">
            <MainChart ticker={selected} fallback={watchlist.data?.find((w) => w.ticker === selected)} />
            <div className="grid min-h-0 grid-cols-2 gap-px">
              <Heatmap portfolio={portfolio} onSelect={select} />
              <PnlChart history={history} portfolio={portfolio.data} />
            </div>
            <PositionsTable portfolio={portfolio} selected={selected} onSelect={select} />
          </div>
          <ChatPanel chat={chat} open={chatChoice} onClose={closeChat} overlay={!docked} inputRef={chatInput} />
        </main>
      </div>
    </PriceStoreContext>
  );
}
