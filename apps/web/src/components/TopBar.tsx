import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import CitySearch from "./CitySearch";
import ScaleSwitch from "./ScaleSwitch";
import PauseBackgroundButton from "./PauseBackgroundButton";
import { useStore } from "@/store/store";
import type { Scale } from "@/lib/types";

const NAV = [
  { to: "/map", label: "Map" },
  { to: "/compare", label: "Compare" },
  { to: "/insights", label: "Insights" },
  { to: "/about", label: "About" },
];

export default function TopBar() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const scale = useStore((s) => s.scale);
  const setScale = useStore((s) => s.setScale);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const setScaleUrl = (s: Scale) => {
    setScale(s);
    const url = new URL(window.location.href);
    url.searchParams.set("scale", s);
    window.history.replaceState(null, "", url.toString());
  };

  return (
    <header
      className={`fixed inset-x-0 top-0 z-40 transition-all duration-200 ${scrolled ? "py-1.5" : "py-3"}`}
      style={{ background: scrolled ? "rgba(255,255,255,0.45)" : "transparent" }}
    >
      <div className="mx-auto w-full max-w-7xl px-4">
        <div
          className="glass glass-sm flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
          style={{
            backdropFilter: `blur(${scrolled ? 24 : 16}px) saturate(140%)`,
            WebkitBackdropFilter: `blur(${scrolled ? 24 : 16}px) saturate(140%)`,
          }}
        >
          <Link to="/" className="flex items-center gap-2 no-underline">
            <span className="font-heading text-lg font-bold tracking-tight text-[var(--ink)]">Urban AQI</span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  `rounded-lg px-2.5 py-1.5 text-sm no-underline transition-colors ${
                    isActive ? "bg-white/60 text-[var(--ink)]" : "text-soft hover:text-[var(--ink)]"
                  }`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="order-last flex w-full items-center gap-2 sm:order-none sm:ml-auto sm:w-auto">
            <CitySearch compact className="min-w-0 flex-1 sm:w-52" />
            <ScaleSwitch value={scale} onChange={setScaleUrl} />
            <PauseBackgroundButton className="hidden sm:inline-flex" />
            <button
              className="btn-ghost md:hidden"
              aria-expanded={menuOpen}
              aria-label="Toggle navigation menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              Menu
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav className="glass glass-sm mt-2 flex flex-col p-2 md:hidden" aria-label="Mobile">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2 text-sm no-underline ${isActive ? "bg-white/60 text-[var(--ink)]" : "text-soft"}`
                }
              >
                {n.label}
              </NavLink>
            ))}
            <div className="mt-1 px-1 md:hidden">
              <PauseBackgroundButton />
            </div>
          </nav>
        )}
      </div>
    </header>
  );
}
