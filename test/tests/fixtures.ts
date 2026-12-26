import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { Api, type TradeReply } from "./api";
import { Gateway } from "./gateway";

interface Setup {
  watched?: boolean;
  held?: number;
}

interface Fixtures {
  api: Api;
  /** Puts made-up tickers, used by one test only, into a known state. Undone after the test. */
  prepare: (tickers: Record<string, Setup>) => Promise<void>;
  gateway: Gateway;
  /** Every test fails on a console error or uncaught exception that it did not allow here. */
  allowConsoleErrors: (pattern: RegExp) => void;
  allowedErrors: RegExp[];
}

/** What Chrome itself logs for an HTTP error, whatever the page does with it. */
export const httpError = (status: number) => new RegExp(`^Failed to load resource: .*status of ${status}\\b`);

export const test = base.extend<Fixtures>({
  api: async ({ request }, use) => use(new Api(request)),

  prepare: async ({ api }, use) => {
    const used = new Set<string>();
    await use(async (tickers) => {
      for (const [ticker, { watched = true, held = 0 }] of Object.entries(tickers)) {
        used.add(ticker);
        await api.watch(ticker); // Trading needs a price feed
        await api.hold(ticker, held);
        if (!watched) await api.unwatch(ticker);
      }
    });
    for (const ticker of used) {
      await api.hold(ticker, 0);
      await api.unwatch(ticker);
    }
  },

  gateway: async ({ baseURL, page }, use) => {
    const gateway = new Gateway(baseURL!);
    await gateway.start();
    await use(gateway);
    await page.close(); // First, or it would log the lost connection
    await gateway.stop();
  },

  allowedErrors: async ({}, use) => use([]),

  allowConsoleErrors: async ({ allowedErrors }, use) => use((pattern) => void allowedErrors.push(pattern)),

  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`Uncaught ${error.stack ?? error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`${message.text()} (${message.location().url})`);
    });
    await use(page);
    const unexpected = errors.filter((error) => !allowedErrors.some((pattern) => pattern.test(error)));
    expect.soft(unexpected, "console errors").toEqual([]);
  },
});

export { expect };

export const usd = (value: number) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The first number shown in an element. */
export async function shownNumber(locator: Locator): Promise<number> {
  const match = (await locator.innerText()).match(/\d[\d,]*(\.\d+)?/);
  return match ? Number(match[0].replaceAll(",", "")) : NaN;
}

export async function openApp(page: Page, url = "/") {
  await page.goto(url);
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "connected");
  await expect(page.locator('[data-testid^="watchlist-row-"]').first()).toBeVisible();
  await expect(page.getByTestId("cash-balance")).toContainText(/\$[\d,]+\.\d\d/);
}

/** Waits until the element shows something else, without any user action. */
export async function expectToChange(locator: Locator) {
  const before = await locator.innerText();
  await expect(locator).not.toHaveText(before, { timeout: 20_000, useInnerText: true });
}

export async function submitTrade(page: Page, ticker: string, side: "buy" | "sell", quantity: string) {
  await page.getByTestId("trade-ticker").fill(ticker);
  await page.getByTestId("trade-quantity").fill(quantity);
  await page.getByTestId(`trade-${side}`).click();
}

/** Trades through the page and returns the server's reply. */
export async function tradeInPage(
  page: Page,
  ticker: string,
  side: "buy" | "sell",
  quantity: string,
): Promise<TradeReply> {
  const reply = page.waitForResponse((r) => r.url().endsWith("/api/portfolio/trade"));
  await submitTrade(page, ticker, side, quantity);
  const response = await reply;
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

export async function removeFromWatchlist(page: Page, ticker: string) {
  await page.getByTestId(`watchlist-row-${ticker}`).hover(); // The button may show on hover only
  await page.getByTestId(`watchlist-remove-${ticker}`).click();
}

export async function sendChat(page: Page, message: string) {
  await page.getByTestId("chat-input").fill(message);
  await page.getByTestId("chat-send").click();
}
