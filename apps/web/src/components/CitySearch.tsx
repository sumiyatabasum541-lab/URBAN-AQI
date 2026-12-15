import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { geocodeCities } from "@/lib/openmeteo";
import { CONFIGURED_CITIES, externalSlug, type CityInfo } from "@/lib/cities";

interface Props {
  autoFocus?: boolean;
  className?: string;
  placeholder?: string;
  onPick?: (city: CityInfo) => void;
  compact?: boolean;
}

/** City autocomplete: the twelve configured cities first, then live Open-Meteo
 * geocoding results for any place on earth. Keyboard operable. */
export default function CitySearch({ autoFocus, className = "", placeholder = "Search a city…", onPick, compact }: Props) {
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(value.trim()), 250);
    return () => clearTimeout(id);
  }, [value]);

  const { data: geocoded, isFetching } = useQuery({
    queryKey: ["city-search", debounced],
    queryFn: () => geocodeCities(debounced, 6),
    enabled: debounced.length >= 2,
    staleTime: 5 * 60_000,
  });

  const options = useMemo<CityInfo[]>(() => {
    const q = debounced.toLowerCase();
    const configured = CONFIGURED_CITIES.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 4);
    const external = (geocoded ?? [])
      .filter((g) => !CONFIGURED_CITIES.some((c) => Math.abs(c.latitude - g.latitude) < 0.35 && Math.abs(c.longitude - g.longitude) < 0.35))
      .filter((g) => !configured.some((c) => c.name.toLowerCase() === g.name.toLowerCase() && c.country === g.country))
      .slice(0, 6);
    return [...configured, ...external];
  }, [debounced, geocoded]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const pick = (city: CityInfo) => {
    setOpen(false);
    setValue(city.name);
    if (onPick) {
      onPick(city);
      return;
    }
    if ("external" in city && city.external) {
      const slug = externalSlug(city.latitude, city.longitude);
      const params = new URLSearchParams({ name: city.name, country: city.country });
      navigate(`/city/${slug}?${params.toString()}`);
      return;
    }
    navigate(`/city/${city.slug}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open || options.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      void pick(options[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls="city-search-options"
        aria-autocomplete="list"
        autoFocus={autoFocus}
        className={`input ${compact ? "h-9 text-sm" : "h-11"}`}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => options.length > 0 && setOpen(true)}
        onKeyDown={onKeyDown}
        aria-label="Search a city"
      />
      {open && (options.length > 0 || isFetching) && (
        <ul
          id="city-search-options"
          role="listbox"
          className="glass glass-sm absolute left-0 right-0 top-full z-50 mt-2 max-h-80 overflow-auto p-1"
        >
          {isFetching && options.length === 0 && <li className="text-soft px-3 py-2 text-sm">Searching…</li>}
          {options.map((c, i) => (
            <li key={`${c.slug}-${i}`} role="option" aria-selected={i === active}>
              <button
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 ${i === active ? "bg-black/5" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => void pick(c)}
              >
                <span>
                  {c.name}
                  <span className="text-soft"> · {c.country}</span>
                </span>
                {(c as { external?: boolean }).external && <span className="badge badge-soft">On demand</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
