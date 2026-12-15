import { useEffect, useRef, useState } from "react";

interface Props {
  value: number | null;
  durationMs?: number;
  className?: string;
  digits?: number;
}

/** Counts up once when the value first loads (PRD 10). Static afterwards. */
export default function CountUp({ value, durationMs = 900, className = "", digits = 0 }: Props) {
  const [display, setDisplay] = useState<number | null>(null);
  const started = useRef(false);
  const from = useRef(0);

  useEffect(() => {
    if (value === null || !Number.isFinite(value)) return;
    if (started.current) {
      setDisplay(value);
      return;
    }
    started.current = true;
    const start = performance.now();
    from.current = 0;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from.current + (value - from.current) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else setDisplay(value);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);

  if (value === null || !Number.isFinite(value)) return <span className={className}>—</span>;
  return (
    <span className={`tabular ${className}`}>
      {display === null ? "0" : display.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}
    </span>
  );
}
