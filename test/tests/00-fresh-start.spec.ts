import { expect, expectToChange, openApp, shownNumber, test } from "./fixtures";

// Needs an untouched database, so this file sorts first (see playwright.config.ts).
const DEFAULT_TICKERS = ["AAPL", "GOOGL", "MSFT", "AMZN", "TSLA", "NVDA", "META", "JPM", "V", "NFLX"];

test("a new database has the default watchlist and $10,000", { tag: "@api" }, async ({ api }) => {
  expect(await api.watched()).toEqual(DEFAULT_TICKERS);
  expect(await api.portfolio()).toEqual({
    cash_balance: 10000,
    positions_value: 0,
    total_value: 10000,
    unrealized_pnl: 0,
    unrealized_pnl_percent: 0,
    positions: [],
  });
  await expect.poll(async () => (await api.history())[0]?.total_value).toBe(10000);
});

test("first launch shows the watchlist, $10,000, live prices and the chat", async ({ page }) => {
  await openApp(page);

  await expect(page.getByTestId("cash-balance")).toContainText("$10,000.00");
  await expect(page.getByTestId("total-value")).toContainText("$10,000.00");
  await expect(page.locator('[data-testid^="watchlist-row-"]')).toHaveCount(DEFAULT_TICKERS.length);
  await expect(page.locator('[data-testid^="position-row-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="heatmap-tile-"]')).toHaveCount(0);
  await expect(page.getByTestId("chat-panel")).toBeVisible();
  await expect(page.getByTestId("chat-input")).toBeVisible();
  await expect(page.getByTestId("main-chart")).toBeVisible();

  await Promise.all(
    DEFAULT_TICKERS.map(async (ticker) => {
      const price = page.getByTestId(`watchlist-price-${ticker}`);
      await expect.poll(() => shownNumber(price)).toBeGreaterThan(1);
      await expectToChange(price);
    }),
  );
});
