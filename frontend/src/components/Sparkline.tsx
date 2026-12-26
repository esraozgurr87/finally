import { useSpark } from "@/hooks/usePrices";

const WIDTH = 72;
const HEIGHT = 22;
const PAD = 2;

/** Price since page load. The row beside it carries the numbers. */
export function Sparkline({ ticker, selected }: { ticker: string; selected: boolean }) {
  const { points } = useSpark(ticker);
  const values = points.map((p) => p.value);
  const low = Math.min(...values);
  const range = Math.max(...values) - low;
  const path = values
    .map((value, i) => {
      const x = PAD + (i / (values.length - 1)) * (WIDTH - 2 * PAD);
      const y = range ? HEIGHT - PAD - ((value - low) / range) * (HEIGHT - 2 * PAD) : HEIGHT / 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true" className="block">
      {values.length > 1 && (
        <polyline
          points={path}
          fill="none"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          className={selected ? "stroke-focus" : "stroke-muted"}
        />
      )}
    </svg>
  );
}
