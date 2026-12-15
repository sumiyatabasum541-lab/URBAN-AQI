import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Scale } from "@/lib/types";

interface AqiStore {
  scale: Scale;
  bgPaused: boolean;
  favorites: string[];
  setScale: (s: Scale) => void;
  setBgPaused: (p: boolean) => void;
  toggleFavorite: (slug: string) => void;
}

export const useStore = create<AqiStore>()(
  persist(
    (set) => ({
      // Indian CPCB NAQI is the default display scale; users can switch to
      // US AQI from the switch in the top bar.
      scale: "in",
      bgPaused: false,
      favorites: [],
      setScale: (scale) => set({ scale }),
      setBgPaused: (bgPaused) => set({ bgPaused }),
      toggleFavorite: (slug) =>
        set((s) => ({
          favorites: s.favorites.includes(slug)
            ? s.favorites.filter((f) => f !== slug)
            : [...s.favorites, slug],
        })),
    }),
    {
      name: "urban-aqi-prefs",
      version: 1,
      // v1: switch the default scale to Indian NAQI once for existing visitors
      // (keeps their other preferences untouched).
      migrate: (persisted) => ({ ...(persisted as object), scale: "in" }) as AqiStore,
      partialize: (s) => ({ scale: s.scale, bgPaused: s.bgPaused, favorites: s.favorites }),
    },
  ),
);
