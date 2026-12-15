import { useMemo } from "react";

interface Props {
  values: (number | null)[];
  color?: string;
  width?: number;
  height?: number;
  label?: string;
}

/** Tiny inline SVG sparkline (no ECharts dependency, cheap to render). */
export default function Sparkline({ values, color = "#6FB3FF", width = 96, height = 28, label }: Props) {
  const path = useMemo(() => {
    const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null && Number.isFinite(p.v));
    if (pts.length < 2) return null;
    const min = Math.min(...pts.map((p) => p.v));
    const max = Math.max(...pts.map((p) => p.v));
    const range = max - min || 1;
    const step = width / (pts.length - 1);
    const d = pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"}${(idx * step).toFixed(1)},${(height - 2 - ((p.v - min) / range) * (height - 4)).toFixed(1)}`)
      .join(" ");
    return d;
  }, [values, width, height]);

  if (!path) return <span className="text-soft text-xs" style={{ width, height, display: "inline-block" }} />;
  return (
    <svg width={width} height={height} role="img" aria-label={label ?? "sparkline"} style={{ display: "inline-block" }}>
      <path d={path} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
