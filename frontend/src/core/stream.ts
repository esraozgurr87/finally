import type { ConnectionStatus, PriceUpdate } from "./types";

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 15000;

interface Handlers {
  onPrices: (event: Record<string, PriceUpdate>) => void;
  onStatus: (status: ConnectionStatus) => void;
}

/**
 * Opens the price stream and keeps it open. EventSource retries dropped
 * connections itself, but gives up for good on an HTTP error; then we reopen it
 * with backoff. Returns a function that closes the stream.
 */
export function openPriceStream({ onPrices, onStatus }: Handlers): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = FIRST_RETRY_MS;

  function connect() {
    clearTimeout(timer);
    source?.close();
    const current = new EventSource("/api/stream/prices");
    source = current;

    current.onopen = () => {
      delay = FIRST_RETRY_MS;
      onStatus("connected");
    };
    current.onmessage = (message) => {
      try {
        onPrices(JSON.parse(message.data));
      } catch {
        console.warn("Ignored an unreadable price event");
      }
    };
    current.onerror = () => {
      if (current.readyState !== EventSource.CLOSED) {
        onStatus("reconnecting");
        return;
      }
      onStatus("disconnected");
      clearTimeout(timer);
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, MAX_RETRY_MS);
    };
  }

  const onOnline = () => {
    if (source?.readyState !== EventSource.OPEN) connect();
  };

  window.addEventListener("online", onOnline);
  connect();

  return () => {
    window.removeEventListener("online", onOnline);
    clearTimeout(timer);
    source?.close();
  };
}
