"use client";

import { useId } from "react";
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

// HQ's charts, on shadcn's chart component (Recharts underneath). Lines are smooth (monotone:
// they never bend past the data), columns are thin with a rounded value end, the grid and axes stay
// quiet, and every chart has a hover readout. Colours: revenue blue, costs orange, net profit deep
// pink, checked as a set for colour-blind safety.

export const CHART = { blue: "#5568AF", orange: "#F37826", profit: "#B8114A", grid: "rgba(13,13,16,0.08)", axis: "#6b6875" } as const;

const axisTick = { fill: CHART.axis, fontSize: 11 };

/** One readout row: the series' key mark, its name, and its value, value first in weight. */
function Row({ color, name, value, line }: { color: string; name: string; value: string; line?: boolean }) {
  return (
    <div className="flex w-full items-center gap-2">
      <i aria-hidden className={cn("flex-none", line ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-[3px]")} style={{ background: color }} />
      <span className="text-muted-foreground">{name}</span>
      <b className="ml-auto pl-3 font-semibold text-foreground tabular-nums">{value}</b>
    </div>
  );
}

/** Columns side by side per period, with an optional smooth line over them (for money over time). */
export function ColumnChart({
  labels,
  series,
  line,
  title,
  format,
}: {
  labels: string[];
  series: { name: string; color: string; values: number[] }[];
  line?: { name: string; color?: string; values: number[] };
  title: string;
  format: (v: number) => string;
}) {
  const config: ChartConfig = Object.fromEntries([
    ...series.map((s, j) => [`s${j}`, { label: s.name, color: s.color }]),
    // keys sort the legend, so the line's comes after the columns' (s0, s1, then t)
    ...(line ? [["t", { label: line.name, color: line.color ?? CHART.profit }]] : []),
  ]);
  const data = labels.map((label, i) => ({
    label,
    ...Object.fromEntries(series.map((s, j) => [`s${j}`, s.values[i] ?? 0])),
    ...(line ? { t: line.values[i] ?? 0 } : {}),
  }));
  return (
    <figure className="grid gap-1">
      <figcaption className="sr-only">{title}</figcaption>
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%" accessibilityLayer>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} tick={axisTick} />
          <YAxis tickLine={false} axisLine={false} width={64} tickMargin={4} tick={axisTick} tickFormatter={(v: number) => format(v)} />
          <ChartTooltip
            cursor={{ fill: "rgba(13,13,16,0.05)", radius: 8 }}
            content={
              <ChartTooltipContent
                className="rounded-xl border-2 border-ink"
                formatter={(value, name, item) => (
                  <Row color={String(item.color)} name={String(config[String(name)]?.label ?? name)} value={format(Number(value))} line={name === "t"} />
                )}
              />
            }
          />
          {series.map((_, j) => (
            <Bar key={j} dataKey={`s${j}`} fill={`var(--color-s${j})`} radius={[4, 4, 0, 0]} maxBarSize={24} />
          ))}
          {line && (
            <Line
              type="monotone"
              dataKey="t"
              stroke="var(--color-t)"
              strokeWidth={2}
              strokeLinecap="round"
              dot={false}
              activeDot={{ r: 4, fill: "var(--color-t)", stroke: "#fff", strokeWidth: 2 }}
            />
          )}
          <ChartLegend content={<ChartLegendContent className="pt-2" />} />
        </ComposedChart>
      </ChartContainer>
    </figure>
  );
}

/** A smooth line with a soft wash under it, for one series over time, and more lines in the readout. */
export function TrendChart({
  points,
  name,
  color = CHART.blue,
  format,
  extra,
}: {
  points: { label: string; value: number }[];
  name: string;
  color?: string;
  format: (v: number) => string;
  /** more figures for the readout at a point, such as engagements beside reach */
  extra?: (i: number) => { name: string; value: string }[];
}) {
  const config: ChartConfig = { value: { label: name, color } };
  const data = points.map((p, i) => ({ ...p, i }));
  const wash = `trend-${useId().replace(/:/g, "")}`;
  return (
    <ChartContainer config={config} className="aspect-auto h-52 w-full">
      <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id={wash} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={CHART.grid} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tick={axisTick} />
        <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tick={axisTick} tickFormatter={(v: number) => format(v)} />
        <ChartTooltip
          cursor={{ stroke: "rgba(13,13,16,0.35)", strokeWidth: 1 }}
          content={
            <ChartTooltipContent
              className="rounded-xl border-2 border-ink"
              formatter={(value, _name, item) => (
                <div className="grid w-full gap-1">
                  <Row color={color} name={name} value={format(Number(value))} line />
                  {(extra?.((item.payload as { i: number }).i) ?? []).map((e) => (
                    <Row key={e.name} color="transparent" name={e.name} value={e.value} line />
                  ))}
                </div>
              )}
            />
          }
        />
        <Area
          type="monotone"
          dataKey="value"
          stroke="var(--color-value)"
          strokeWidth={2}
          fill={`url(#${wash})`}
          dot={false}
          activeDot={{ r: 4, fill: "var(--color-value)", stroke: "#fff", strokeWidth: 2 }}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/** A small trend for a stat tile: smooth, with a soft wash and a dot on the latest value. No axes. */
export function Sparkline({ values, color = CHART.profit }: { values: number[]; color?: string }) {
  const config: ChartConfig = { v: { label: "Trend", color } };
  const data = values.map((v, i) => ({ v, i }));
  const last = values.length - 1;
  const wash = `spark-${useId().replace(/:/g, "")}`;
  return (
    <ChartContainer config={config} className="mt-1 aspect-auto h-9 w-full" aria-hidden>
      <AreaChart data={data} margin={{ top: 5, right: 5, left: 5, bottom: 1 }}>
        <defs>
          <linearGradient id={wash} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--color-v)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--color-v)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis hide domain={[(min: number) => Math.min(0, min), "dataMax"]} />
        <Area
          type="monotone"
          dataKey="v"
          stroke="var(--color-v)"
          strokeWidth={2}
          fill={`url(#${wash})`}
          isAnimationActive={false}
          dot={(p: { index?: number; cx?: number; cy?: number }) =>
            p.index === last ? <circle key="end" cx={p.cx} cy={p.cy} r={3.5} fill="var(--color-v)" stroke="#fff" strokeWidth={2} /> : <g key={`d${p.index}`} />
          }
        />
      </AreaChart>
    </ChartContainer>
  );
}
