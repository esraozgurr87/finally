import { flashes, recordFlashes } from "./colors";
import { expect, expectToChange, openApp, removeFromWatchlist, shownNumber, test, tradeInPage } from "./fixtures";

test("add and remove a ticker", async ({ page, api, prepare }) => {
  await prepare({ E2EADD: { watched: false } });
  await openApp(page);
  const row = page.getByTestId("watchlist-row-E2EADD");
  await expect(row).toHaveCount(0);

  await page.getByTestId("watchlist-add-input").fill("e2eadd");
  await page.getByTestId("watchlist-add-button").click();
  await expect(row).toBeVisible();
  await expect(row).toContainText("E2EADD");
  await expectToChange(page.getByTestId("watchlist-price-E2EADD"));
  expect(await api.watched()).toContain("E2EADD");

  await removeFromWatchlist(page, "E2EADD");
  await expect(row).toHaveCount(0);
  await expect.poll(() => api.watched()).not.toContain("E2EADD");
});

test("a duplicate or invalid ticker adds no row", async ({ page, prepare, allowConsoleErrors }) => {
  allowConsoleErrors(/status of 4\d\d/);
  await prepare({ E2EDUP: {}, E2ENEXT: { watched: false } });
  await openApp(page);
  const rows = page.locator('[data-testid^="watchlist-row-"]');
  await expect(page.getByTestId("watchlist-row-E2EDUP")).toBeVisible();
  const count = await rows.count();

  const input = page.getByTestId("watchlist-add-input");
  for (const text of ["E2EDUP", "123"]) {
    await expect(input).toBeEnabled();
    await input.fill(text);
    await input.press("Enter");
  }
  // A valid addition afterwards proves that the earlier ones have been dealt with
  await expect(input).toBeEnabled();
  await input.fill("E2ENEXT");
  await page.getByTestId("watchlist-add-button").click();
  await expect(page.getByTestId("watchlist-row-E2ENEXT")).toBeVisible();
  await expect(rows).toHaveCount(count + 1);
});

test("clicking a ticker shows it in the main chart", async ({ page, prepare }) => {
  await prepare({ E2EONE: {}, E2ETWO: {} });
  await openApp(page);
  const chart = page.getByTestId("main-chart");
  for (const ticker of ["E2EONE", "E2ETWO", "E2EONE"]) {
    await page.getByTestId(`watchlist-price-${ticker}`).click();
    await expect(chart).toHaveAttribute("data-ticker", ticker);
    await expect(chart.locator("canvas, svg").first()).toBeVisible();
  }
});

test("rows show a sparkline", async ({ page, prepare }) => {
  await prepare({ E2ESPARK: {} });
  await openApp(page);
  // Wider than an icon
  await expect
    .poll(() =>
      page
        .getByTestId("watchlist-row-E2ESPARK")
        .locator("svg, canvas")
        .evaluateAll((all) => Math.max(0, ...all.map((e) => e.getBoundingClientRect().width))),
    )
    .toBeGreaterThan(30);
});

test("prices flash green on a rise and red on a fall, then fade", async ({ page, prepare, gateway }) => {
  await prepare({ E2EFLASH: {} });
  gateway.takeOverStream();
  await openApp(page, gateway.url);
  await expect.poll(() => gateway.streamCount).toBe(1);
  const price = page.getByTestId("watchlist-price-E2EFLASH");

  gateway.sendPrice("E2EFLASH", 100, 100);
  await expect(price).toContainText("100.00");
  await recordFlashes(page, "E2EFLASH");
  await page.mouse.move(0, 0); // No hover colours
  await expect.poll(async () => (await flashes(page)).at(-1)).toBe("none");
  const before = (await flashes(page)).length;
  const since = async () => (await flashes(page)).slice(before);

  gateway.sendPrice("E2EFLASH", 101, 100);
  await expect(price).toContainText("101.00");
  await expect.poll(since, { timeout: 3_000 }).toEqual(["green", "none"]);

  gateway.sendPrice("E2EFLASH", 99, 101);
  await expect(price).toContainText("99.00");
  await expect.poll(since, { timeout: 3_000 }).toEqual(["green", "none", "red", "none"]);
});

test("removing a watched ticker keeps a held position live and sellable", async ({ page, api, prepare }) => {
  await prepare({ E2EKEEP: { held: 5 } });
  await openApp(page);
  const row = page.getByTestId("position-row-E2EKEEP");
  await expect(row).toBeVisible();

  await removeFromWatchlist(page, "E2EKEEP");
  await expect(page.getByTestId("watchlist-row-E2EKEEP")).toHaveCount(0);
  await expect.poll(() => api.watched()).not.toContain("E2EKEEP");

  await expect(row).toBeVisible();
  await expectToChange(row);
  expect(await shownNumber(page.getByTestId("position-quantity-E2EKEEP"))).toBe(5);

  await tradeInPage(page, "E2EKEEP", "sell", "5");
  await expect(row).toHaveCount(0);
});
