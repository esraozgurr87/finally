export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Squarified treemap. Values must be positive; rectangles come back in input
 * order. Pass values largest first for the squarest tiles.
 */
export function squarify(values: number[], width: number, height: number): Rect[] {
  const total = values.reduce((sum, v) => sum + v, 0);
  if (!total || width <= 0 || height <= 0) return [];
  const areas = values.map((v) => (v / total) * width * height);

  const rects: Rect[] = [];
  const free: Rect = { x: 0, y: 0, width, height };
  let start = 0;
  while (start < areas.length) {
    const side = Math.min(free.width, free.height);
    let end = start + 1;
    while (end < areas.length && worst(areas.slice(start, end + 1), side) <= worst(areas.slice(start, end), side)) {
      end++;
    }
    placeRow(areas.slice(start, end), free, rects);
    start = end;
  }
  return rects;
}

/** The most elongated aspect ratio in a row laid along `side`. */
function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  return Math.max((side ** 2 * Math.max(...row)) / sum ** 2, sum ** 2 / (side ** 2 * Math.min(...row)));
}

/** Lays a row along the short side of the free space, then shrinks that space. */
function placeRow(row: number[], free: Rect, out: Rect[]) {
  const sum = row.reduce((a, b) => a + b, 0);
  const vertical = free.width >= free.height;
  const thickness = sum / (vertical ? free.height : free.width);
  let offset = 0;
  for (const area of row) {
    const length = area / thickness;
    out.push(
      vertical
        ? { x: free.x, y: free.y + offset, width: thickness, height: length }
        : { x: free.x + offset, y: free.y, width: length, height: thickness },
    );
    offset += length;
  }
  if (vertical) {
    free.x += thickness;
    free.width -= thickness;
  } else {
    free.y += thickness;
    free.height -= thickness;
  }
}
