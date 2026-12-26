import type { ChatResponse, Portfolio, Side, Snapshot, Trade, WatchlistItem } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError("Can't reach the server. Check that FinAlly is running.", 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new ApiError(
      typeof detail === "string" ? detail : `The server returned an error (${response.status}).`,
      response.status,
    );
  }
  if (body === null) throw new ApiError("The server sent a reply that couldn't be read.", response.status);
  return body as T;
}

const post = <T>(path: string, payload: unknown) =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

export const api = {
  portfolio: () => request<Portfolio>("/api/portfolio"),
  history: () => request<Snapshot[]>("/api/portfolio/history"),
  watchlist: () => request<WatchlistItem[]>("/api/watchlist"),
  trade: (ticker: string, quantity: number, side: Side) =>
    post<{ trade: Trade; portfolio: Portfolio }>("/api/portfolio/trade", { ticker, quantity, side }),
  addTicker: (ticker: string) => post<{ ticker: string; added: boolean }>("/api/watchlist", { ticker }),
  removeTicker: (ticker: string) =>
    request<{ ticker: string; removed: boolean }>(`/api/watchlist/${encodeURIComponent(ticker)}`, {
      method: "DELETE",
    }),
  chat: (message: string) => post<ChatResponse>("/api/chat", { message }),
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
