import { useEffect, useRef } from "react";
import {
  AreaSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  LineStyle,
  TickMarkType,
  type UTCTimestamp,
} from "lightweight-charts";
import { price as formatPrice } from "@/core/format";
import type { Point } from "@/core/series";

const FONT = '"Archivo Variable", "Helvetica Neue", Arial, sans-serif';

// In the viewer's time zone; the library would show UTC.
const MINUTES = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const DAY = { month: "short", day: "numeric" } as const;
const secondsClock = new Intl.DateTimeFormat("en-US", { ...MINUTES, second: "2-digit" });
const clock = new Intl.DateTimeFormat("en-US", MINUTES);
const day = new Intl.DateTimeFormat("en-US", DAY);
const dayAndClock = new Intl.DateTimeFormat("en-US", { ...DAY, ...MINUTES });

function tickLabel(time: unknown, type: TickMarkType, seconds: boolean) {
  const format = seconds ? secondsClock : type <= TickMarkType.DayOfMonth ? day : clock;
  return format.format(Number(time) * 1000);
}

interface AreaChartProps {
  points: Point[];
  /** Six-digit hex. */
  color: string;
  /** Shows the library's attribution logo, which its license asks for once per page. */
  attribution?: boolean;
  /** Labels times to the second, for short spans, instead of by minute and day. */
  seconds?: boolean;
}

/** A single line with a light wash beneath it, always showing all its points. */
export function AreaChart({ points, color, attribution = false, seconds = false }: AreaChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);

  useEffect(() => {
    const api = createChart(container.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#93a1b2",
        fontFamily: FONT,
        fontSize: 11,
        attributionLogo: attribution,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: "#1f2833" } },
      rightPriceScale: {
        borderVisible: false,
        minimumWidth: 64,
        entireTextOnly: true,
        scaleMargins: { top: 0.12, bottom: 0.1 },
      },
      timeScale: {
        borderColor: "#28323f",
        allowBoldLabels: false,
        tickMarkMaxCharacterLength: 9,
        tickMarkFormatter: (time: unknown, type: TickMarkType) => tickLabel(time, type, seconds),
      },
      localization: {
        timeFormatter: (time: unknown) => (seconds ? secondsClock : dayAndClock).format(Number(time) * 1000),
        priceFormatter: formatPrice,
      },
      crosshair: {
        vertLine: { color: "#93a1b2", style: LineStyle.Solid, labelBackgroundColor: "#28323f" },
        horzLine: { color: "#28323f", style: LineStyle.Solid, labelBackgroundColor: "#28323f" },
      },
      handleScroll: false,
      handleScale: false,
    });
    series.current = api.addSeries(AreaSeries, {
      lineColor: color,
      lineWidth: 2,
      topColor: `${color}26`,
      bottomColor: `${color}05`,
      priceLineVisible: false,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderColor: "#121820",
      crosshairMarkerBorderWidth: 2,
    });
    chart.current = api;
    api.timeScale().subscribeSizeChange(() => api.timeScale().fitContent());

    // Canvas text does not repaint by itself once the web font arrives.
    let removed = false;
    void document.fonts?.ready.then(() => {
      if (!removed) api.applyOptions({ layout: { fontFamily: FONT } });
    });
    return () => {
      removed = true;
      api.remove();
    };
  }, [color, attribution, seconds]);

  useEffect(() => {
    series.current?.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    chart.current?.timeScale().fitContent();
  }, [points, color, attribution, seconds]);

  return <div ref={container} className="absolute inset-0" />;
}
