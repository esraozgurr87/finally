import { expect, test } from "./fixtures";

test.describe("API", { tag: "@api" }, () => {
  test("health", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("unknown API paths and wrong methods are JSON errors", async ({ request }) => {
    for (const path of ["/api", "/api/nope", "/api/portfolio/nope"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(await response.json()).toEqual({ detail: expect.any(String) });
    }
    expect((await request.get("/api/portfolio/trade")).status()).toBe(405);
  });

  test("buying and selling moves cash, shares and average cost exactly", async ({ api, prepare }) => {
    await prepare({ E2EMATH: {} });
    const { cash_balance: start } = await api.portfolio();
    const snapshots = await api.history();

    const first = await api.trade("e2emath", "buy", 2);
    expect(first.trade).toMatchObject({ ticker: "E2EMATH", side: "buy", quantity: 2 });
    expect(first.portfolio.cash_balance).toBeCloseTo(start - 2 * first.trade.price, 1);

    const second = await api.trade("E2EMATH", "buy", 0.5);
    const cost = 2 * first.trade.price + 0.5 * second.trade.price;
    const held = second.portfolio.positions.find((p) => p.ticker === "E2EMATH")!;
    expect(held.quantity).toBeCloseTo(2.5, 9);
    expect(held.avg_cost).toBeCloseTo(cost / 2.5, 4);
    expect(held.market_value).toBeCloseTo(2.5 * held.current_price, 1);
    expect(held.unrealized_pnl).toBeCloseTo(2.5 * (held.current_price - held.avg_cost), 1);

    const third = await api.trade("E2EMATH", "sell", 1);
    const left = third.portfolio.positions.find((p) => p.ticker === "E2EMATH")!;
    expect(left.quantity).toBeCloseTo(1.5, 9);
    expect(left.avg_cost).toBeCloseTo(held.avg_cost, 6);

    const last = await api.trade("E2EMATH", "sell", 1.5);
    expect(last.portfolio.positions.map((p) => p.ticker)).not.toContain("E2EMATH");
    expect(last.portfolio.cash_balance).toBeCloseTo(
      start - cost + third.trade.price + 1.5 * last.trade.price,
      1,
    );

    const after = await api.history();
    const newest = snapshots.at(-1)!.recorded_at;
    expect(after.filter((s) => s.recorded_at > newest).length).toBeGreaterThanOrEqual(4);
    const times = after.map((s) => s.recorded_at);
    expect(times).toEqual([...times].sort());
  });

  test("weights add up to 1 and totals to cash plus positions", async ({ api, prepare }) => {
    await prepare({ E2EWA: { held: 1 }, E2EWB: { held: 2 } });
    const portfolio = await api.portfolio();
    expect(portfolio.positions.reduce((sum, p) => sum + p.weight, 0)).toBeCloseTo(1, 4);
    expect(portfolio.total_value).toBeCloseTo(portfolio.cash_balance + portfolio.positions_value, 1);
  });

  test("rejected trades change nothing", async ({ api, prepare }) => {
    await prepare({ E2EREJ: { held: 2 }, E2EGONE: { watched: false } });
    const cash = (await api.portfolio()).cash_balance;
    const cases: [string, string, unknown, number, RegExp][] = [
      ["E2EREJ", "buy", 1_000_000, 400, /insufficient cash/i],
      ["E2EREJ", "sell", 2.01, 400, /insufficient shares/i],
      ["E2EGONE", "buy", 1, 400, /watchlist/i],
      ["E2EGONE", "sell", 1, 400, /own/i],
      ["E2EREJ", "hold", 1, 400, /side/i],
      ["E2EREJ", "buy", 0, 400, /positive/i],
      ["E2EREJ", "buy", -1, 400, /positive/i],
      ["not a ticker", "buy", 1, 400, /invalid ticker/i],
      ["E2EREJ", "buy", "1", 422, /quantity/i],
      ["E2EREJ", "buy", null, 422, /quantity/i],
    ];
    for (const [ticker, side, quantity, status, detail] of cases) {
      const response = await api.postTrade(ticker, side, quantity);
      expect(response.status(), `${side} ${quantity} ${ticker}`).toBe(status);
      expect((await response.json()).detail).toMatch(detail);
    }
    expect((await api.portfolio()).cash_balance).toBe(cash);
    expect((await api.position("E2EREJ"))?.quantity).toBe(2);
  });

  test("simultaneous buys cannot overspend", async ({ api, prepare }) => {
    await prepare({ E2ERACE: {} });
    const { cash_balance: cash } = await api.portfolio();
    const quantity = (cash * 0.4) / (await api.price("E2ERACE"));
    const replies = await Promise.all(Array.from({ length: 5 }, () => api.postTrade("E2ERACE", "buy", quantity)));
    expect(replies.map((r) => r.status()).sort()).toEqual([200, 200, 400, 400, 400]);
    expect((await api.portfolio()).cash_balance).toBeGreaterThanOrEqual(0);
  });

  test("watchlist add and remove", async ({ api, prepare, request }) => {
    await prepare({ E2EWL: { watched: false } });
    const add = (ticker: string) => request.post("/api/watchlist", { data: { ticker } });

    const added = await add(" e2ewl ");
    expect(added.status()).toBe(201);
    expect(await added.json()).toEqual({ ticker: "E2EWL", added: true });
    expect((await add("E2EWL")).status()).toBe(200);
    expect((await api.watched()).filter((t) => t === "E2EWL")).toHaveLength(1);
    expect(await api.price("E2EWL")).toBeGreaterThan(0);

    expect((await request.delete("/api/watchlist/e2ewl")).status()).toBe(200);
    expect((await request.delete("/api/watchlist/E2EWL")).status()).toBe(404);
    expect(await api.watched()).not.toContain("E2EWL");
    for (const bad of ["", "1ABC", "TOOLONGTICKER", "<b>"]) expect((await add(bad)).status(), bad).toBe(400);
  });

  test("the price stream carries every tracked ticker, held ones included", async ({ api, prepare, baseURL }) => {
    await prepare({ E2EHELD: { held: 1, watched: false }, E2EDROP: { watched: false } });
    const response = await fetch(`${baseURL}/api/stream/prices`, { signal: AbortSignal.timeout(20_000) });
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const events: Record<string, Record<string, unknown>>[] = [];
    let text = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      text += decoder.decode(chunk, { stream: true });
      const parts = text.split("\n\n");
      text = parts.pop()!;
      for (const part of parts) if (part.startsWith("data: ")) events.push(JSON.parse(part.slice(6)));
      if (events.length >= 3) break;
    }

    expect(Object.keys(events[0])).toEqual(expect.arrayContaining([...(await api.watched()), "E2EHELD"]));
    expect(Object.keys(events[0])).not.toContain("E2EDROP");
    expect(events[0].E2EHELD).toMatchObject({
      ticker: "E2EHELD",
      price: expect.any(Number),
      previous_price: expect.any(Number),
      timestamp: expect.any(Number),
      direction: expect.stringMatching(/^(up|down|flat)$/),
    });
    expect(events[2].E2EHELD.timestamp).toBeGreaterThan(events[0].E2EHELD.timestamp as number);
  });

  test("mocked chat runs actions and reports failures", async ({ api, prepare, request }) => {
    await prepare({ E2EBOT: { watched: false } });
    const chat = async (message: string) => {
      const response = await request.post("/api/chat", { data: { message } });
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    };

    expect(await chat("How am I doing?")).toEqual({
      message: expect.stringMatching(/^Mock response:.*\$[\d,]+\.\d\d/),
      trades: [],
      watchlist_changes: [],
    });

    // The watchlist change comes first, which makes the ticker tradable
    expect(await chat("add E2EBOT and buy 2 shares of E2EBOT, then sell 5 E2EBOT")).toMatchObject({
      watchlist_changes: [{ ticker: "E2EBOT", action: "add", status: "applied", error: null }],
      trades: [
        { ticker: "E2EBOT", side: "buy", quantity: 2, status: "executed", price: expect.any(Number), error: null },
        { side: "sell", quantity: 5, status: "failed", price: null, error: expect.stringMatching(/insufficient shares/i) },
      ],
    });
    expect((await api.position("E2EBOT"))?.quantity).toBe(2);

    expect((await request.post("/api/chat", { data: {} })).status()).toBe(422);
  });
});
