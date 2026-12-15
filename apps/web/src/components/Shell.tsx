import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import TopBar from "./TopBar";
import Footer from "./Footer";
import VideoBackground from "./VideoBackground";
import { useLenis } from "@/hooks/useLenis";

/** Global layout: video background, fixed glass top bar, page content, footer. */
export default function Shell() {
  const location = useLocation();
  useLenis();

  // Scroll to top on navigation (except when a hash target exists).
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0 });
  }, [location.pathname, location.hash]);

  return (
    <div className="relative flex min-h-screen flex-col">
      <VideoBackground />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 glass glass-sm px-4 py-2 text-sm no-underline">
        Skip to content
      </a>
      <TopBar />
      <AnimatePresence mode="wait" initial={false}>
        <main id="main" className="flex-1 pt-20" key={location.pathname}>
          <Outlet />
        </main>
      </AnimatePresence>
      <Footer />
    </div>
  );
}
