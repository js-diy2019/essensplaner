import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // `server-only` wirft im normalen Node-Laufwerk; für Tests leer mappen.
      "server-only": path.resolve(__dirname, "tests/helpers/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    // Integrations-Tests teilen sich EINE Test-DB (truncateAll pro Test) –
    // Dateien dürfen nicht parallel laufen, sonst räumt eine Datei die
    // Daten der anderen weg (FK-Fehler/500, besonders auf CI-Runnern).
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
