import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FlashPrice } from "@/components/FlashPrice";
import { Workstation } from "@/components/Workstation";
import type { ChatResponse } from "@/core/types";
import { failure, FakeEventSource, portfolio, position, type Routes, stubApi, update, watched } from "./fakes";

const id = screen.getByTestId;

async function start(routes?: Routes) {
  const api = stubApi(routes);
  render(<Workstation />);
  await waitFor(() => expect(id("cash-balance")).toHaveTextContent("$"));
  act(() => FakeEventSource.latest.open());
  return { api, user: userEvent.setup() };
}

const stream = (...updates: ReturnType<typeof update>[]) => act(() => FakeEventSource.latest.send(...updates));

describe("price flash", () => {
  it("adds a green or red class on a change, then removes it", () => {
    vi.useFakeTimers();
    const { rerender } = render(<FlashPrice value={100} testId="p" />);
    expect(id("p")).not.toHaveClass("flash-up");
    rerender(<FlashPrice value={101} testId="p" />);
    expect(id("p")).toHaveClass("flash-up");
    vi.advanceTimersByTime(200);
    expect(id("p")).not.toHaveClass("flash-up");
    rerender(<FlashPrice value={100} testId="p" />);
    expect(id("p")).toHaveClass("flash-down");
    expect(id("p")).not.toHaveClass("flash-up");
  });
});

describe("watchlist", () => {
  it("lists watched tickers only, with live price and daily change", async () => {
    await start({ "GET /api/watchlist": [watched("AAPL"), watched("PYPL", null)] });
    expect(id("watchlist-price-PYPL")).toHaveTextContent("\u2014");
    stream(update("AAPL", 110, 1), update("TSLA", 250, 1));
    expect(id("watchlist-price-AAPL")).toHaveTextContent("110.00");
    expect(id("watchlist-row-AAPL")).toHaveTextContent("+10.00%");
    expect(screen.queryByTestId("watchlist-row-TSLA")).not.toBeInTheDocument();
  });

  it("adds and removes tickers", async () => {
    const rows = [watched("AAPL")];
    const { user } = await start({
      "GET /api/watchlist": () => rows,
      "POST /api/watchlist": ({ ticker }: { ticker: string }) => {
        rows.push(watched(ticker));
        return { ticker, added: true };
      },
      "DELETE /api/watchlist/AAPL": () => {
        rows.shift();
        return { ticker: "AAPL", removed: true };
      },
    });
    await user.type(id("watchlist-add-input"), "pypl");
    await user.click(id("watchlist-add-button"));
    expect(await screen.findByTestId("watchlist-row-PYPL")).toBeInTheDocument();
    expect(id("watchlist-add-input")).toHaveValue("");

    await user.click(id("watchlist-remove-AAPL"));
    await waitFor(() => expect(screen.queryByTestId("watchlist-row-AAPL")).not.toBeInTheDocument());
    expect(id("main-chart")).toHaveAttribute("data-ticker", "PYPL");
  });

  it("shows why a ticker was refused and keeps what was typed", async () => {
    const { user } = await start({ "POST /api/watchlist": failure(400, "Invalid ticker") });
    await user.type(id("watchlist-add-input"), "1X{Enter}");
    expect(await screen.findByText("Invalid ticker")).toBeInTheDocument();
    expect(id("watchlist-add-input")).toHaveValue("1X");
  });

  it("explains an empty list, and recovers from a failed load", async () => {
    const { api, user } = await start({ "GET /api/watchlist": failure(500, "Database is locked") });
    expect(await within(id("watchlist")).findByRole("alert")).toHaveTextContent("Database is locked");
    api.routes["GET /api/watchlist"] = [];
    await user.click(within(id("watchlist")).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/watchlist is empty/)).toBeInTheDocument();
  });

  it("keeps the last data and says so when a refresh fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = await start();
    api.routes["GET /api/watchlist"] = failure(500, "Database is locked");
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(screen.getByText(/may be out of date. Database is locked/)).toBeInTheDocument();
    expect(id("watchlist-row-AAPL")).toBeInTheDocument();
  });

  it("keeps each ticker's chart history when switching", async () => {
    const { user } = await start();
    stream(update("AAPL", 100, 1), update("MSFT", 200, 1));
    stream(update("AAPL", 120, 2), update("MSFT", 210, 2));
    await user.click(id("watchlist-row-MSFT"));
    expect(id("main-chart")).toHaveAttribute("data-ticker", "MSFT");
    stream(update("AAPL", 110, 3), update("MSFT", 205, 3));
    await user.click(id("watchlist-row-AAPL"));
    expect(
      screen.getByRole("img", { name: /AAPL price line, low 100.00, high 120.00, latest 110.00/ }),
    ).toBeInTheDocument();
  });
});

describe("portfolio", () => {
  const holding = { "GET /api/portfolio": portfolio(1000, [position("AAPL", 10, 100)]) };

  it("revalues the header, positions and heatmap as prices stream", async () => {
    await start(holding);
    expect(id("heatmap-tile-AAPL")).toHaveAttribute("data-pnl", "flat");
    stream(update("AAPL", 110, 1));
    expect(id("total-value")).toHaveTextContent("$2,100.00");
    expect(id("cash-balance")).toHaveTextContent("$1,000.00");
    expect(id("position-row-AAPL")).toHaveTextContent("+$100.00+10.00%");
    expect(id("heatmap-tile-AAPL")).toHaveAttribute("data-pnl", "gain");
    stream(update("AAPL", 90, 2));
    expect(id("heatmap-tile-AAPL")).toHaveAttribute("data-pnl", "loss");
  });

  it("buys, then refreshes the portfolio and history", async () => {
    const trade = vi.fn(() => ({
      trade: { id: "1", ticker: "AAPL", side: "buy", quantity: 2, price: 100, executed_at: "" },
      portfolio: portfolio(9800, [position("AAPL", 2, 100)]),
    }));
    const { api, user } = await start({ "POST /api/portfolio/trade": trade });
    api.routes["GET /api/portfolio/history"] = [{ total_value: 10000, recorded_at: "2026-01-01T00:00:00+00:00" }];
    await user.type(id("trade-quantity"), "2");
    await user.click(id("trade-buy"));
    expect(await screen.findByText("Bought 2 AAPL at $100.00.")).toBeInTheDocument();
    expect(trade).toHaveBeenCalledWith({ ticker: "AAPL", quantity: 2, side: "buy" });
    expect(id("cash-balance")).toHaveTextContent("$9,800.00");
    expect(id("position-quantity-AAPL")).toHaveTextContent("2");
    await waitFor(() => expect(id("pnl-chart")).toHaveAttribute("data-points", "1"));
  });

  it("checks the quantity and shows a rejected trade", async () => {
    const { api, user } = await start({ "POST /api/portfolio/trade": failure(400, "Insufficient shares") });
    for (const bad of ["0", "-1", "abc", "1e3"]) {
      await user.clear(id("trade-quantity"));
      await user.type(id("trade-quantity"), bad);
      await user.click(id("trade-sell"));
      expect(id("trade-message")).toHaveTextContent("Enter a quantity above zero.");
    }
    expect(api.calls("POST /api/portfolio/trade")).toBe(0);
    await user.clear(id("trade-quantity"));
    await user.type(id("trade-quantity"), "5");
    await user.click(id("trade-sell"));
    await waitFor(() => expect(id("trade-message")).toHaveTextContent("Insufficient shares"));
    expect(id("trade-quantity")).toHaveValue("5");
  });

  it("refreshes history on a timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = await start();
    const before = api.calls("GET /api/portfolio/history");
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(api.calls("GET /api/portfolio/history")).toBeGreaterThan(before);
  });
});

describe("connection status", () => {
  it("follows the stream", async () => {
    await start();
    expect(id("connection-status")).toHaveAttribute("data-status", "connected");
    act(() => FakeEventSource.latest.fail(FakeEventSource.CONNECTING));
    expect(id("connection-status")).toHaveAttribute("data-status", "reconnecting");
    act(() => FakeEventSource.latest.fail(FakeEventSource.CLOSED));
    expect(id("connection-status")).toHaveAttribute("data-status", "disconnected");
  });
});

describe("chat", () => {
  const reply: ChatResponse = {
    message: "Done.\nNot completed:",
    trades: [
      { ticker: "NVDA", side: "buy", quantity: 5, price: 800, status: "executed", error: null },
      { ticker: "NVDA", side: "buy", quantity: 500, price: null, status: "failed", error: "Insufficient cash" },
      { ticker: "", side: "" as "buy", quantity: 0, price: null, status: "failed", error: "Trade has no ticker" },
    ],
    watchlist_changes: [{ ticker: "PYPL", action: "add", status: "applied", error: null }],
  };

  it("shows a loading state, then the reply with each action, and refreshes the data", async () => {
    let answer!: (reply: ChatResponse) => void;
    const { api, user } = await start({ "POST /api/chat": () => new Promise((resolve) => (answer = resolve)) });
    await user.type(id("chat-input"), "Buy NVDA{Enter}");
    expect(id("chat-message-user")).toHaveTextContent("Buy NVDA");
    expect(id("chat-loading")).toBeInTheDocument();
    expect(id("chat-send")).toBeDisabled();

    api.routes["GET /api/portfolio"] = portfolio(6000, [position("NVDA", 5, 800)]);
    await act(async () => answer(reply));
    expect(screen.queryByTestId("chat-loading")).not.toBeInTheDocument();
    expect(id("chat-message-assistant")).toHaveTextContent("Done.");
    const [bought, refused, malformed] = screen.getAllByTestId("chat-action-trade");
    expect(bought).toHaveTextContent("Bought 5 NVDA at $800.00");
    expect(bought).toHaveAttribute("data-status", "executed");
    expect(refused).toHaveTextContent("Couldn't buy 500 NVDAInsufficient cash");
    expect(refused).toHaveAttribute("data-status", "failed");
    expect(malformed).toHaveTextContent("Couldn't place a tradeTrade has no ticker");
    expect(id("chat-action-watchlist")).toHaveTextContent("Added PYPL to the watchlist");
    expect(await screen.findByTestId("position-row-NVDA")).toBeInTheDocument();
  });

  it("offers to resend a message that failed", async () => {
    const { api, user } = await start({ "POST /api/chat": failure(503, "OPENROUTER_API_KEY is not set") });
    await user.type(id("chat-input"), "Hello{Enter}");
    expect(await screen.findByTestId("chat-error")).toHaveTextContent("OPENROUTER_API_KEY is not set");
    const chat = vi.fn(() => ({ message: "Hi", trades: [], watchlist_changes: [] }));
    api.routes["POST /api/chat"] = chat;
    await user.click(screen.getByRole("button", { name: "Send again" }));
    expect(await screen.findByTestId("chat-message-assistant")).toHaveTextContent("Hi");
    expect(chat).toHaveBeenCalledWith({ message: "Hello" });
    expect(screen.queryByTestId("chat-error")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("chat-message-user")).toHaveLength(1);
  });

  it("collapses and reopens, keeping the conversation", async () => {
    const { user } = await start({ "POST /api/chat": { message: "Hi", trades: [], watchlist_changes: [] } });
    await user.type(id("chat-input"), "Hello{Enter}");
    await screen.findByTestId("chat-message-assistant");
    await user.click(id("chat-toggle"));
    expect(id("chat-panel")).toHaveClass("hidden");
    expect(id("chat-toggle")).toHaveAttribute("aria-expanded", "false");
    await user.click(id("chat-toggle"));
    expect(id("chat-panel")).not.toHaveClass("hidden");
    expect(id("chat-message-assistant")).toHaveTextContent("Hi");
  });
});
