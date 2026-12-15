import { Link } from "react-router-dom";
import PageTransition from "@/components/PageTransition";
import { usePageMeta } from "@/hooks/usePageMeta";

export default function NotFound() {
  usePageMeta("Page not found", "The page you were looking for does not exist.");
  return (
    <PageTransition>
      <div className="mx-auto max-w-2xl px-4 pt-24 text-center">
        <h1 className="text-[56px]">Nothing here</h1>
        <p className="text-soft mt-2">That link does not match any page. The air quality is probably fine, though.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to="/" className="btn-solid no-underline">Go to the landing page</Link>
          <Link to="/map" className="btn-ghost no-underline">Open the map</Link>
        </div>
      </div>
    </PageTransition>
  );
}
