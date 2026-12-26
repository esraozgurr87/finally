export interface Point {
  /** Unix seconds, aligned to the series step. */
  time: number;
  value: number;
}

export interface Series {
  /** Seconds covered by one point. */
  step: number;
  points: Point[];
}

export const emptySeries = (): Series => ({ step: 1, points: [] });

/**
 * Adds a price to a bounded series. Each point holds the last price of its time
 * bucket. When the series is full, buckets double in length and neighbours merge,
 * so it always spans everything since page load at an even spacing.
 */
export function append(series: Series, timestamp: number, value: number, max: number): Series {
  const last = series.points.at(-1);
  const time = Math.floor(timestamp / series.step) * series.step;
  if (last && time < last.time) return series;
  if (last && time === last.time) {
    return { ...series, points: [...series.points.slice(0, -1), { time, value }] };
  }
  const points = [...series.points, { time, value }];
  return points.length > max ? coarsen({ step: series.step, points }) : { ...series, points };
}

function coarsen({ step, points }: Series): Series {
  const next = step * 2;
  const merged: Point[] = [];
  for (const point of points) {
    const time = Math.floor(point.time / next) * next;
    if (merged.at(-1)?.time === time) merged[merged.length - 1] = { time, value: point.value };
    else merged.push({ time, value: point.value });
  }
  return { step: next, points: merged };
}
