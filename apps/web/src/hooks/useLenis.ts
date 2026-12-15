import { useEffect } from "react";
import Lenis from "lenis";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";

/** Smooth scrolling (PRD 10). Disabled for reduced motion and on touch devices
 * where native scrolling is smoother. */
export function useLenis(): void {
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    if (reduced || !window.matchMedia("(hover: hover)").matches) return;
    const lenis = new Lenis({ duration: 1.1, smoothWheel: true });
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, [reduced]);
}
