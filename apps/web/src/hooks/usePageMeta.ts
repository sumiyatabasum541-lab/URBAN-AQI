import { useEffect } from "react";

/** Unique <title> and meta description per route (PRD 9). */
export function usePageMeta(title: string, description?: string): void {
  useEffect(() => {
    document.title = `${title} — Urban AQI`;
    if (description) {
      let meta = document.querySelector('meta[name="description"]');
      if (!meta) {
        meta = document.createElement("meta");
        meta.setAttribute("name", "description");
        document.head.appendChild(meta);
      }
      meta.setAttribute("content", description);
    }
  }, [title, description]);
}
