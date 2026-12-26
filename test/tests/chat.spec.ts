import { expect, httpError, openApp, sendChat, shownNumber, test, usd } from "./fixtures";

test("a message gets a reply, with a loading indicator meanwhile", async ({ page }) => {
  await openApp(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/chat", async (route) => {
    await held;
    await route.continue();
  });

  await sendChat(page, "How is my portfolio?");
  await expect(page.getByTestId("chat-message-user").last()).toContainText("How is my portfolio?");
  await expect(page.getByTestId("chat-loading")).toBeVisible();
  await expect(page.getByTestId("chat-message-assistant").filter({ hasText: "Mock response:" })).toHaveCount(0);
  release();
  await expect(page.getByTestId("chat-message-assistant").last()).toContainText(/Mock response:.*\$[\d,]+\.\d\d/);
  await expect(page.getByTestId("chat-loading")).toBeHidden();
  await expect(page.getByTestId("chat-input")).toHaveValue("");
});

test("chat trades appear inline and in the portfolio", async ({ page, api, prepare }) => {
  await prepare({ E2ECHAT: {} });
  await openApp(page);
  const trades = page.getByTestId("chat-action-trade");

  await sendChat(page, "buy 2 shares of E2ECHAT");
  await expect(trades).toHaveCount(1);
  await expect(trades.last()).toHaveAttribute("data-status", "executed");
  await expect(trades.last()).toContainText("E2ECHAT");
  await expect.poll(() => shownNumber(page.getByTestId("position-quantity-E2ECHAT"))).toBe(2);
  await expect(page.getByTestId("cash-balance")).toContainText(usd((await api.portfolio()).cash_balance));

  await sendChat(page, "sell 2 E2ECHAT");
  await expect(trades).toHaveCount(2);
  await expect(trades.last()).toHaveAttribute("data-status", "executed");
  await expect(page.getByTestId("position-row-E2ECHAT")).toHaveCount(0);
  await expect(page.getByTestId("cash-balance")).toContainText(usd((await api.portfolio()).cash_balance));
});

test("chat watchlist changes appear inline and in the watchlist", async ({ page, prepare }) => {
  await prepare({ E2ECW: { watched: false } });
  await openApp(page);
  const changes = page.getByTestId("chat-action-watchlist");

  await sendChat(page, "watch E2ECW");
  await expect(changes).toHaveCount(1);
  await expect(changes.last()).toHaveAttribute("data-status", "applied");
  await expect(changes.last()).toContainText("E2ECW");
  await expect(page.getByTestId("watchlist-row-E2ECW")).toBeVisible();

  await sendChat(page, "remove E2ECW");
  await expect(changes).toHaveCount(2);
  await expect(changes.last()).toHaveAttribute("data-status", "applied");
  await expect(page.getByTestId("watchlist-row-E2ECW")).toHaveCount(0);
});

test("failed chat actions are shown as failed and change nothing", async ({ page, api, prepare }) => {
  await prepare({ E2ECF: {}, E2ENOT: { watched: false } });
  const start = (await api.portfolio()).cash_balance;
  await openApp(page);

  await sendChat(page, "remove E2ENOT and buy 1000000 E2ECF");
  const trade = page.getByTestId("chat-action-trade");
  const change = page.getByTestId("chat-action-watchlist");
  await expect(trade).toHaveAttribute("data-status", "failed");
  await expect(trade).toContainText("E2ECF");
  await expect(change).toHaveAttribute("data-status", "failed");
  await expect(change).toContainText("E2ENOT");
  await expect(page.getByTestId("chat-panel")).toContainText(/insufficient cash/i);
  await expect(page.getByTestId("chat-panel")).toContainText(/not on the watchlist/i);

  await expect(page.getByTestId("cash-balance")).toContainText(usd(start));
  await expect(page.getByTestId("position-row-E2ECF")).toHaveCount(0);
  expect((await api.portfolio()).cash_balance).toBe(start);
});

test("a failed request shows the reason and the chat stays usable", async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors(httpError(502));
  await openApp(page);
  await page.route(
    "**/api/chat",
    (route) => route.fulfill({ status: 502, json: { detail: "The assistant is unavailable." } }),
    { times: 1 },
  );
  await sendChat(page, "first");
  await expect(page.getByTestId("chat-panel")).toContainText("The assistant is unavailable.");
  await expect(page.getByTestId("chat-loading")).toBeHidden();

  await sendChat(page, "second");
  await expect(page.getByTestId("chat-message-assistant").last()).toContainText("Mock response:");
});

test("the panel collapses and reopens with its conversation", async ({ page }) => {
  await openApp(page);
  await sendChat(page, "remember this");
  await expect(page.getByTestId("chat-message-assistant").last()).toContainText("Mock response:");

  await page.getByTestId("chat-toggle").click();
  await expect(page.getByTestId("chat-input")).not.toBeInViewport();
  await page.getByTestId("chat-toggle").click();
  await expect(page.getByTestId("chat-input")).toBeInViewport();
  await expect(page.getByTestId("chat-message-user").last()).toContainText("remember this");
});
