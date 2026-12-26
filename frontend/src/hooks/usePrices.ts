import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { PriceStore } from "@/core/priceStore";
import { openPriceStream } from "@/core/stream";
import type { ConnectionStatus } from "@/core/types";

export const PriceStoreContext = createContext<PriceStore>(new PriceStore());

export const usePriceStore = () => useContext(PriceStoreContext);

/** The latest update for one ticker. Re-renders only when that ticker changes. */
export function usePrice(ticker: string) {
  const store = usePriceStore();
  const get = useCallback(() => store.getPrice(ticker), [store, ticker]);
  return useSyncExternalStore(store.subscribe, get, get);
}

export function usePrices() {
  const store = usePriceStore();
  return useSyncExternalStore(store.subscribe, store.getPrices, store.getPrices);
}

export function useSpark(ticker: string) {
  const store = usePriceStore();
  const get = useCallback(() => store.getSpark(ticker), [store, ticker]);
  return useSyncExternalStore(store.subscribe, get, get);
}

/** Feeds the store from the server. Reports "reconnecting" until first connected. */
export function usePriceStream(store: PriceStore): ConnectionStatus {
  const [status, setStatus] = useState<ConnectionStatus>("reconnecting");
  useEffect(() => openPriceStream({ onPrices: (event) => store.ingest(event), onStatus: setStatus }), [store]);
  return status;
}
