import type { Portfolio } from "./api";
import { renderedHue } from "./colors";
import {
  expect,
  expectToChange,
  httpError,
  openApp,
  removeFromWatchlist,
  shownNumber,
  submitTrade,
  test,
  tradeInPage,
  usd,
} from "./fixtures";

test("buy, then sell part, then sell the rest", async ({ page, api, prepare }) => {
  await prepare({ E2EBUY: {} });
  const start = (await api.portfolio()).cash_balance;
  await openApp(page);
  const cash = page.getByTestId("cash-balance");
  const quantity = page.getByTestId("position-quantity-E2EBUY");
  await expect(cash).toContainText(usd(start));
  await expect(quantity).toHaveCount(0);

  const bought = await tradeInPage(page, "E2EBUY", "buy", "2.5");
  expect(bought.trade).toMatchObject({ ticker: "E2EBUY", side: "buy", quantity: 2.5 });
  expect(bought.portfolio.cash_balance).toBeCloseTo(start - 2.5 * bought.trade.price, 1);
  await expect(cash).toContainText(usd(bought.portfolio.cash_balance));
  await expect.poll(() => shownNumber(quantity)).toBe(2.5);
  await expect(page.getByTestId("position-row-E2EBUY")).toContainText(bought.trade.price.toFixed(2));
  await expect(page.getByTestId("heatmap-tile-E2EBUY")).toBeVisible();
  await expect(page.getByTestId("trade-message")).toContainText("E2EBUY");

  const sold = await tradeInPage(page, "E2EBUY", "sell", "1");
  expect(sold.portfolio.cash_balance).toBeGreaterThan(bought.portfolio.cash_balance);
  await expect(cash).toContainText(usd(sold.portfolio.cash_balance));
  await expect.poll(() => shownNumber(quantity)).toBe(1.5);

  const closed = await tradeInPage(page, "E2EBUY", "sell", "1.5");
  await expect(cash).toContainText(usd(closed.portfolio.cash_balance));
  await expect(page.getByTestId("position-row-E2EBUY")).toHaveCount(0);
  await expect(page.getByTestId("heatmap-tile-E2EBUY")).toHaveCount(0);
});

test("failed trades show the reason and change nothing", async ({ page, api, prepare, allowConsoleErrors }) => {
  allowConsoleErrors(httpError(400));
  await prepare({ E2EFAIL: { held: 2 }, E2ENONE: { watched: false } });
  const start = (await api.portfolio()).cash_balance;
  await openApp(page);
  const message = page.getByTestId("trade-message");

  await submitTrade(page, "E2EFAIL", "buy", "1000000");
  await expect(message).toContainText(/insufficient cash/i);
  await submitTrade(page, "E2EFAIL", "sell", "3");
  await expect(message).toContainText(/insufficient shares/i);
  await submitTrade(page, "E2ENONE", "buy", "1");
  await expect(message).toContainText(/watchlist/i);

  await expect(page.getByTestId("cash-balance")).toContainText(usd(start));
  expect(await shownNumber(page.getByTestId("position-quantity-E2EFAIL"))).toBe(2);
  await expect(page.getByTestId("position-row-E2ENONE")).toHaveCount(0);
  expect((await api.portfolio()).cash_balance).toBe(start);
  expect((await api.position("E2EFAIL"))?.quantity).toBe(2);
});

test("the header total and positions follow live prices", async ({ page, api, prepare }) => {
  await prepare({ E2ELIVE: { held: 10 } });
  await openApp(page);
  const total = page.getByTestId("total-value");
  await expectToChange(total);
  await expectToChange(page.getByTestId("position-row-E2ELIVE"));
  await expect
    .poll(async () => {
      const [shown, actual] = [await shownNumber(total), (await api.portfolio()).total_value];
      return Math.abs(shown - actual) / actual;
    })
    .toBeLessThan(0.002);
});

test("the P&L chart gains a point after a trade", async ({ page, prepare }) => {
  await prepare({ E2EPNL: {} });
  await openApp(page);
  const chart = page.getByTestId("pnl-chart");
  const points = async () => Number(await chart.getAttribute("data-points"));
  await expect.poll(points).toBeGreaterThan(0);
  const before = await points();
  await tradeInPage(page, "E2EPNL", "buy", "1");
  await expect.poll(points).toBeGreaterThan(before);
  await expect(chart.locator("canvas, svg").first()).toBeVisible();
});

test("heatmap tiles are sized by weight and coloured by P&L", async ({ page, api, prepare }) => {
  await prepare({ E2EGAIN: {}, E2ELOSS: {} });
  await api.hold("E2EGAIN", 1500 / (await api.price("E2EGAIN")));
  await api.hold("E2ELOSS", 500 / (await api.price("E2ELOSS")));

  // Live P&L hovers around zero, so make it decisive by changing only the average cost
  await page.route("**/api/portfolio", async (route) => {
    const response = await route.fetch();
    const portfolio: Portfolio = await response.json();
    for (const position of portfolio.positions) {
      if (position.ticker === "E2EGAIN") position.avg_cost = position.current_price * 0.8;
      else if (position.ticker === "E2ELOSS") position.avg_cost = position.current_price * 1.25;
      else continue;
      position.unrealized_pnl = position.quantity * (position.current_price - position.avg_cost);
      position.unrealized_pnl_percent = (position.current_price / position.avg_cost - 1) * 100;
    }
    await route.fulfill({ response, json: portfolio });
  });
  await openApp(page);

  const gain = page.getByTestId("heatmap-tile-E2EGAIN");
  const loss = page.getByTestId("heatmap-tile-E2ELOSS");
  await expect(gain).toHaveAttribute("data-pnl", "gain");
  await expect(loss).toHaveAttribute("data-pnl", "loss");
  await expect.poll(() => renderedHue(page, gain)).toBe("green");
  await expect.poll(() => renderedHue(page, loss)).toBe("red");

  const area = async (tile: typeof gain) => {
    const box = (await tile.boundingBox())!;
    return box.width * box.height;
  };
  const ratio = (await area(gain)) / (await area(loss));
  expect(ratio).toBeGreaterThan(2.4);
  expect(ratio).toBeLessThan(3.75);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the portfolio and watchlist survive a reload", async ({ page, api, prepare }) => {
  await prepare({ E2ESAVE: {}, E2EOFF: {} });
  await openApp(page);
  const { portfolio } = await tradeInPage(page, "E2ESAVE", "buy", "3");
  await removeFromWatchlist(page, "E2EOFF");
  await expect(page.getByTestId("watchlist-row-E2EOFF")).toHaveCount(0);
  await expect.poll(() => api.watched()).not.toContain("E2EOFF");

  await page.reload();
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("cash-balance")).toContainText(usd(portfolio.cash_balance));
  await expect.poll(() => shownNumber(page.getByTestId("position-quantity-E2ESAVE"))).toBe(3);
  await expect(page.getByTestId("watchlist-row-E2ESAVE")).toBeVisible();
  await expect(page.getByTestId("watchlist-row-E2EOFF")).toHaveCount(0);
  await expect
    .poll(async () => Number(await page.getByTestId("pnl-chart").getAttribute("data-points")))
    .toBeGreaterThan(0);
});
