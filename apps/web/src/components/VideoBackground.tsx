import { useEffect, useRef, useState } from "react";
import { useStore } from "@/store/store";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { shouldUseMobileVideo } from "@/lib/format";

/**
 * Fixed full-viewport looping video at z-index -2 with a light veil overlay at
 * -1 (keeps the design white while the video stays visible). Mobile variant
 * under 768px or when the user has data saver on. Pauses when the tab is
 * hidden (Page Visibility API) or when the user pauses it. Falls back to the
 * poster, then to a calm light gradient, if the video cannot play.
 */
export default function VideoBackground() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgPaused = useStore((s) => s.bgPaused);
  const reduced = usePrefersReducedMotion();
  const [failed, setFailed] = useState(false);
  const [mobile] = useState(() => shouldUseMobileVideo());

  // Load after first paint so the poster shows immediately.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Respect the user pause toggle.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (bgPaused) v.pause();
    else if (!reduced && !document.hidden) void v.play().catch(() => setFailed(true));
  }, [bgPaused, reduced]);

  // Pause when the tab is hidden.
  useEffect(() => {
    const onVisibility = () => {
      const v = videoRef.current;
      if (!v) return;
      if (document.hidden) v.pause();
      else if (!bgPaused && !reduced) void v.play().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [bgPaused, reduced]);

  return (
    <>
      <div className="fixed inset-0 -z-2 overflow-hidden" style={{ zIndex: -2 }} aria-hidden="true">
        <div className="absolute inset-0 bg-fallback" />
        {ready && !failed && !reduced && (
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full object-cover"
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            poster="/media/source/bg-poster.jpg"
            onError={() => setFailed(true)}
          >
            {!mobile && <source src="/media/source/bg.webm" type="video/webm" />}
            <source src={mobile ? "/media/source/bg-mobile.mp4" : "/media/source/bg.mp4"} type="video/mp4" />
          </video>
        )}
        {ready && (failed || reduced) && (
          <img
            src="/media/source/bg-poster.jpg"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={(e) => ((e.currentTarget.style.display = "none"))}
          />
        )}
      </div>
      <div className="fixed inset-0 pointer-events-none" style={{ zIndex: -1, background: "var(--overlay)" }} aria-hidden="true" />
    </>
  );
}
