import type { Locator, Page } from "@playwright/test";

export type Hue = "green" | "red" | "none";

/** Classifies the average colour an element really shows on screen, as strongly green, red or neither. */
export async function renderedHue(page: Page, locator: Locator): Promise<Hue> {
  const png = (await locator.screenshot()).toString("base64");
  const [r, g, b] = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < pixels.length; i++) if (i % 4 < 3) sum[i % 4] += pixels[i];
    return sum.map((total) => total / (pixels.length / 4));
  }, png);
  if (g > r + 15 && g > b) return "green";
  if (r > g + 15 && r > b) return "red";
  return "none";
}

/**
 * Starts recording, on every animation frame, whether the price cell of a
 * watchlist row (or the row, or anything between them) has a green or red background.
 */
export async function recordFlashes(page: Page, ticker: string) {
  await page.evaluate((ticker) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const hue = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color; // Also converts oklch() and the like
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      if (a < 15) return "none";
      if (g > r * 1.3 && g > b) return "green";
      return r > g * 1.5 && r > b ? "red" : "none";
    };
    const seen: string[] = [];
    (window as unknown as { flashes: string[] }).flashes = seen;
    const sample = () => {
      const row = document.querySelector(`[data-testid="watchlist-row-${ticker}"]`);
      const price = document.querySelector(`[data-testid="watchlist-price-${ticker}"]`);
      if (row && price) {
        const elements = [...price.querySelectorAll("*")];
        for (let e: Element | null = price; e; e = e === row ? null : e.parentElement) elements.push(e);
        const current =
          elements.map((e) => hue(getComputedStyle(e).backgroundColor)).find((h) => h !== "none") ?? "none";
        if (current !== seen.at(-1)) seen.push(current);
      }
      requestAnimationFrame(sample);
    };
    sample();
  }, ticker);
}

/** The distinct background states since recording started, in order. */
export const flashes = (page: Page) =>
  page.evaluate(() => (window as unknown as { flashes: string[] }).flashes);
