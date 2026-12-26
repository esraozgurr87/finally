const MINUS = "\u2212";

const fixed2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const upTo4 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

/** Rounds to cents first, so that -0.001 reads as zero rather than minus zero. */
const cents = (value: number) => Math.round(value * 100) / 100 || 0;

function sign(rounded: number): string {
  if (rounded > 0) return "+";
  return rounded < 0 ? MINUS : "";
}

export const price = (value: number) => fixed2.format(value);
export const money = (value: number) => `${value < 0 ? MINUS : ""}$${fixed2.format(Math.abs(value))}`;
export const quantity = (value: number) => upTo4.format(value);

export function signedMoney(value: number): string {
  const v = cents(value);
  return `${sign(v)}$${fixed2.format(Math.abs(v))}`;
}

export function signedPercent(value: number): string {
  const v = cents(value);
  return `${sign(v)}${fixed2.format(Math.abs(v))}%`;
}

export type Tone = "gain" | "loss" | "flat";

/** The sign as displayed: amounts that round to zero cents are flat. */
export function tone(value: number | null | undefined): Tone {
  const v = cents(value ?? 0);
  if (v > 0) return "gain";
  return v < 0 ? "loss" : "flat";
}

export const toneClass: Record<Tone, string> = { gain: "text-up", loss: "text-down", flat: "text-muted" };
