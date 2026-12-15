import { categoryFor } from "@/lib/aqi";

/** AQI value with its category dot. Color is a data signal, always paired with
 * the category name (never color alone — PRD 16). */
export default function AqiBadge({
  aqi,
  scale,
  size = "md",
  showCategory = true,
  category: categoryOverride,
}: {
  aqi: number | null | undefined;
  scale: string;
  size?: "sm" | "md" | "lg";
  showCategory?: boolean;
  category?: string | null;
}) {
  const cat = categoryFor(aqi, scale);
  const color = cat?.color ?? "#8899AA";
  const label = categoryOverride ?? cat?.label ?? null;
  const valueSize = size === "lg" ? "text-6xl" : size === "md" ? "text-3xl" : "text-xl";
  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-block rounded-full"
        style={{ background: color, width: size === "lg" ? 14 : 10, height: size === "lg" ? 14 : 10 }}
      />
      <span className={`tabular font-bold ${valueSize}`}>{aqi ?? "—"}</span>
      {showCategory && label && <span className="text-soft text-sm">{label}</span>}
      <span className="sr-only">{aqi ? `AQI ${aqi}${label ? `, ${label}` : ""}` : "AQI unavailable"}</span>
    </div>
  );
}
