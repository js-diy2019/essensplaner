import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* Standalone output nur für das Produktions-Image (docker/Dockerfile setzt
     NEXT_OUTPUT=standalone), damit `pnpm start` lokal funktioniert. */
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  /* M1 bewusst ohne Cache Components: die Anwendung ist vollständig
     session-basiert (Auth.js liest Cookies auf jeder geschützten Route),
     klassische dynamische Routen liefern hier echte Server-Redirects.
     Cache-Components-Adoption kann in einem späteren Milestone erfolgen. */
  cacheComponents: false,
  /* M5: Kein Quelltext-Mapping und keine Debug-Indikatoren im Produktiv-
     build (DEBUG aus); Fehlerseiten zeigen nie Stacktraces. */
  productionBrowserSourceMaps: false,
  devIndicators: false,
  /* Tailwind-CSS-Loader für Turbopack (Standard von create-next-app). */
  turbopack: {
    rules: {
      "*.css": {
        loaders: [{ loader: "@tailwindcss/turbopack" }],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
