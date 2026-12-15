import { Link } from "react-router-dom";
import PauseBackgroundButton from "./PauseBackgroundButton";

const ATTRIBUTION =
  "Air quality and weather data from the Open-Meteo API (CAMS ENSEMBLE model). " +
  "Map tiles from CARTO, map data from OpenStreetMap contributors.";

export default function Footer() {
  return (
    <footer className="mx-auto mt-16 w-full max-w-7xl px-4 pb-10">
      <div className="glass-strong glass-sm p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="text-soft text-sm leading-relaxed">
            <p className="m-0">
              {ATTRIBUTION}{" "}
              <Link to="/about" className="text-[var(--accent)]">
                Methodology and credits
              </Link>
            </p>
            <p className="m-0 mt-1 text-xs opacity-80">
              General health guidance only, not medical advice. Location is only used in your browser to pick a
              nearby city; coordinates are never stored.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <PauseBackgroundButton />
          </div>
        </div>
      </div>
    </footer>
  );
}
