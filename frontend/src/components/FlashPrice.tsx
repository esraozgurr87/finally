import { useEffect, useRef } from "react";
import { price as formatPrice } from "@/core/format";

const FLASH_MS = 80;

interface FlashPriceProps {
  value: number | null;
  className?: string;
  testId?: string;
}

/** A price whose background flashes green or red when it changes, then fades. */
export function FlashPrice({ value, className = "", testId }: FlashPriceProps) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);

  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    const span = element.current;
    if (!span || before === null || value === null || before === value) return;

    const flash = value > before ? "flash-up" : "flash-down";
    span.classList.add(flash);
    const timer = setTimeout(() => span.classList.remove(flash), FLASH_MS);
    return () => {
      clearTimeout(timer);
      span.classList.remove(flash);
    };
  }, [value]);

  return (
    <span ref={element} data-testid={testId} className={`flash ${className}`}>
      {value === null ? "\u2014" : formatPrice(value)}
    </span>
  );
}
