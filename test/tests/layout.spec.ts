import { expect, openApp, test, tradeInPage } from "./fixtures";

const PANELS = ["watchlist", "main-chart", "portfolio-heatmap", "pnl-chart", "positions-table"];

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]) {
  test.describe(`at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("every panel is usable and nothing overlaps", async ({ page, prepare }) => {
      await prepare({ E2ELAY: { held: 5 } });
      await openApp(page);
      await expect(page.getByTestId("heatmap-tile-E2ELAY")).toBeVisible();
      for (const id of ["cash-balance", "total-value", "connection-status", "watchlist", "main-chart"]) {
        await expect(page.getByTestId(id)).toBeInViewport();
      }

      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways, "horizontal page overflow").toBeLessThanOrEqual(0);

      const boxes = await Promise.all(
        PANELS.map(async (id) => ({ id, box: (await page.getByTestId(id).boundingBox())! })),
      );
      for (const [i, { id, box }] of boxes.entries()) {
        expect(box.width, `${id} width`).toBeGreaterThan(150);
        expect(box.height, `${id} height`).toBeGreaterThan(60);
        for (const other of boxes.slice(i + 1)) {
          const x = Math.min(box.x + box.width, other.box.x + other.box.width) - Math.max(box.x, other.box.x);
          const y = Math.min(box.y + box.height, other.box.y + other.box.height) - Math.max(box.y, other.box.y);
          expect(Math.min(x, y), `${id} overlaps ${other.id}`).toBeLessThanOrEqual(1);
        }
      }

      // Real clicks fail if something covers the control
      await page.getByTestId("watchlist-price-E2ELAY").click();
      await expect(page.getByTestId("main-chart")).toHaveAttribute("data-ticker", "E2ELAY");
      await tradeInPage(page, "E2ELAY", "sell", "1");
      await page.getByTestId("watchlist-add-input").click();
      const input = page.getByTestId("chat-input");
      if (!(await input.isVisible())) await page.getByTestId("chat-toggle").click();
      await input.click();
      await expect(input).toBeInViewport({ ratio: 1 });
    });
  });
}

test("a normal session logs no console errors", async ({ page, prepare }) => {
  // The page fixture checks this for every test; here it covers one long session
  await prepare({ E2ELOG: {} });
  await openApp(page);
  await tradeInPage(page, "E2ELOG", "buy", "1");
  await page.getByTestId("watchlist-price-E2ELOG").click();
  await page.getByTestId("chat-toggle").click();
  await page.getByTestId("chat-toggle").click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.reload();
  await expect(page.getByTestId("position-row-E2ELOG")).toBeVisible();
});
