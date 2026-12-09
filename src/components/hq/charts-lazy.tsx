"use client";

import dynamic from "next/dynamic";

// HQ's charts, loaded in the browser only. Recharts draws nothing useful on the server, and
// leaving it out keeps the Cloudflare Worker under the free plan's size limit. Each placeholder
// holds the chart's space so nothing jumps when it arrives.

export { CHART } from "./chart-colors";

const hold = (className: string) =>
  function ChartSpace() {
    return <div aria-hidden className={className} />;
  };

export const ColumnChart = dynamic(() => import("./charts").then((m) => m.ColumnChart), { ssr: false, loading: hold("h-64 w-full") });
export const TrendChart = dynamic(() => import("./charts").then((m) => m.TrendChart), { ssr: false, loading: hold("h-52 w-full") });
export const Sparkline = dynamic(() => import("./charts").then((m) => m.Sparkline), { ssr: false, loading: hold("mt-1 h-9 w-full") });
