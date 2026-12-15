import type { Scale } from "@/lib/types";

interface Props {
  value: Scale;
  onChange: (s: Scale) => void;
  className?: string;
}

/** Segmented US / Indian scale switch. */
export default function ScaleSwitch({ value, onChange, className = "" }: Props) {
  const options: { id: Scale; label: string }[] = [
    { id: "us", label: "US" },
    { id: "in", label: "India" },
  ];
  return (
    <div className={`glass glass-sm flex p-0.5 ${className}`} role="group" aria-label="AQI scale">
      {options.map((o) => (
        <button
          key={o.id}
          className={`rounded-[10px] px-3 py-1 text-sm font-semibold transition-colors ${
            value === o.id ? "bg-white/70 text-[var(--ink)] shadow-sm" : "text-soft hover:text-[var(--ink)]"
          }`}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
