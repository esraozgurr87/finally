import { expect, expectToChange, openApp, shownNumber, test, tradeInPage } from "./fixtures";

for (const outage of ["drop", "unavailable"] as const) {
  const name = outage === "drop" ? "a dropped connection" : "a server that answers 503 for a while";

  test(`the price stream recovers from ${name}`, async ({ page, prepare, gateway, allowConsoleErrors }) => {
    allowConsoleErrors(/^Failed to load resource/);
    await prepare({ E2ENET: {} });
    await openApp(page, gateway.url);
    const status = page.getByTestId("connection-status");
    const price = page.getByTestId("watchlist-price-E2ENET");
    await expectToChange(price);

    gateway[outage]();
    await expect(status).toHaveAttribute("data-status", /^(reconnecting|disconnected)$/);
    const stale = await price.innerText();
    // Still down after several attempts, and the page keeps its last prices
    await expect.poll(() => gateway.refusedStreams, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    await expect(status).not.toHaveAttribute("data-status", "connected");
    await expect(price).toHaveText(stale, { useInnerText: true });

    gateway.restore();
    await expect(status).toHaveAttribute("data-status", "connected", { timeout: 30_000 });
    await expect(price).not.toHaveText(stale, { useInnerText: true });
    await expectToChange(price);

    await tradeInPage(page, "E2ENET", "buy", "1");
    await expect.poll(() => shownNumber(page.getByTestId("position-quantity-E2ENET"))).toBe(1);
  });
}
