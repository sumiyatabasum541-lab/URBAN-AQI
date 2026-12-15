import { lazy, Suspense } from "react";
import { createBrowserRouter } from "react-router-dom";
import Shell from "./components/Shell";

// All routes are code-split.
const Landing = lazy(() => import("./pages/Landing"));
const CityDashboard = lazy(() => import("./pages/CityDashboard"));
const MapPage = lazy(() => import("./pages/MapPage"));
const Compare = lazy(() => import("./pages/Compare"));
const Insights = lazy(() => import("./pages/Insights"));
const About = lazy(() => import("./pages/About"));
const NotFound = lazy(() => import("./pages/NotFound"));

function page(node: React.ReactNode) {
  return <Suspense fallback={<div className="p-16"><div className="skeleton mx-auto h-40 max-w-3xl" /></div>}>{node}</Suspense>;
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Shell />,
    children: [
      { index: true, element: page(<Landing />) },
      { path: "city/:slug", element: page(<CityDashboard />) },
      { path: "map", element: page(<MapPage />) },
      { path: "compare", element: page(<Compare />) },
      { path: "insights", element: page(<Insights />) },
      { path: "about", element: page(<About />) },
      { path: "*", element: page(<NotFound />) },
    ],
  },
]);
