"use client";

import { useEffect, useRef, useState } from "react";

export interface ChartPoint {
  readonly x: number;
  readonly y: number;
  /** What the point is, in the tooltip: a time or a test. */
  readonly name: string;
}

const LEFT = 40;
const RIGHT = 10;
const TOP = 8;
const BOTTOM = 20;

/** A round number at or above `n`, that halves well. */
export function roundUp(n: number): number {
  if (n <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 4, 6, 8, 10].find((m) => m * unit >= n) ?? 10) * unit;
}

/** The width of an element, followed as it changes. 0 before it is known. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * One measure as a line, from zero up. A crosshair follows the pointer to the
 * nearest point and says its value. With `focusable`, the arrow keys do too.
 */
export function LineChart({
  title,
  points,
  format,
  top,
  height,
  ends,
  focusable = false,
}: {
  title: string;
  /** In the order of `x`. At least two. */
  points: readonly ChartPoint[];
  format: (y: number) => string;
  /** The top of the scale. By default a round number above every point. */
  top?: number;
  height: number;
  /** What the ends of the horizontal axis are called. */
  ends: readonly [string, string];
  focusable?: boolean;
}) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;
  const max = top ?? roundUp(Math.max(...points.map((p) => p.y)));
  const span = last.x - first.x || 1;
  const x = (p: ChartPoint): number =>
    LEFT + ((p.x - first.x) / span) * Math.max(0, width - LEFT - RIGHT);
  const y = (value: number): number =>
    TOP + (1 - Math.min(value, max) / max) * (height - TOP - BOTTOM);
  const line = points
    .map((p) => `${x(p).toFixed(1)},${y(p.y).toFixed(1)}`)
    .join(" ");
  const base = y(0);
  const shown =
    at === null ? undefined : points[Math.min(at, points.length - 1)];
  const values = points.map((p) => p.y);
  const summary = `${title}, from ${format(first.y)} to ${format(last.y)}, lowest ${format(Math.min(...values))}, highest ${format(Math.max(...values))}`;

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div
        ref={ref}
        className="chart-plot"
        style={{ height }}
        role="img"
        aria-label={summary}
        tabIndex={focusable ? 0 : undefined}
        onPointerMove={(event) => {
          const pointer =
            event.clientX - event.currentTarget.getBoundingClientRect().left;
          let nearest = 0;
          points.forEach((p, i) => {
            const best = points[nearest] ?? p;
            if (Math.abs(x(p) - pointer) < Math.abs(x(best) - pointer))
              nearest = i;
          });
          setAt(nearest);
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(event) => {
          if (!focusable) return;
          const from = at ?? points.length - 1;
          const to = {
            ArrowLeft: at === null ? from : from - 1,
            ArrowRight: from + 1,
            Home: 0,
            End: points.length - 1,
          }[event.key];
          if (to === undefined) return;
          event.preventDefault();
          setAt(Math.max(0, Math.min(points.length - 1, to)));
        }}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {[0, max / 2, max].map((tick) => (
              <g key={tick}>
                <line
                  className="chart-grid"
                  x1={LEFT}
                  x2={width - RIGHT}
                  y1={y(tick)}
                  y2={y(tick)}
                />
                <text
                  className="chart-label"
                  x={LEFT - 8}
                  y={y(tick)}
                  textAnchor="end"
                  dominantBaseline="middle"
                >
                  {format(tick)}
                </text>
              </g>
            ))}
            <text className="chart-label" x={LEFT} y={height - 4}>
              {ends[0]}
            </text>
            <text
              className="chart-label"
              x={width - RIGHT}
              y={height - 4}
              textAnchor="end"
            >
              {ends[1]}
            </text>
            <polygon
              className="chart-area"
              points={`${x(first)},${base} ${line} ${x(last)},${base}`}
            />
            <polyline className="chart-line" points={line} />
            {shown && (
              <line
                className="chart-cross"
                x1={x(shown)}
                x2={x(shown)}
                y1={TOP}
                y2={base}
              />
            )}
            <circle
              className="chart-dot"
              cx={x(shown ?? last)}
              cy={y((shown ?? last).y)}
              r={4}
            />
          </svg>
        )}
        {shown && (
          <div
            className="chart-tip"
            role="status"
            data-side={x(shown) > width / 2 ? "left" : "right"}
            style={{ left: x(shown) }}
          >
            <strong>{format(shown.y)}</strong> {shown.name}
          </div>
        )}
      </div>
    </figure>
  );
}

/** A small line without scale, for a row of a table that has the numbers. */
export function Sparkline({ values }: { values: readonly number[] }) {
  if (values.length < 2) return null;
  const [w, h, pad] = [96, 24, 4];
  const low = Math.min(...values);
  const range = Math.max(...values) - low;
  const points = values.map((value, i) => ({
    x: pad + (i / (values.length - 1)) * (w - 2 * pad),
    y: range === 0 ? h / 2 : h - pad - ((value - low) / range) * (h - 2 * pad),
  }));
  const last = points.at(-1);
  return (
    <svg className="sparkline" width={w} height={h} aria-hidden="true">
      <polyline
        className="chart-line"
        points={points
          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
          .join(" ")}
      />
      {last && <circle className="chart-dot" cx={last.x} cy={last.y} r={3} />}
    </svg>
  );
}
