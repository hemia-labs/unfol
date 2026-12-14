import tailwindcss from "@tailwindcss/vite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { salesAgent } from "./agent-server";

export default defineConfig({
  plugins: [tailwindcss(), salesAgent()],
  // Keep the acceptance server's optimized dependencies separate from local Vite sessions.
  cacheDir: process.env.UNFOL_E2E_DIR ? join(process.env.UNFOL_E2E_DIR, "vite") : undefined,
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Scan test pages too so loading ZUNO does not reload concurrent Playwright pages.
  optimizeDeps: { entries: ["index.html", "*/index.html", "tests/*.html", "!dist/**"] },
  server: { port: 5183, strictPort: true },
  build: {
    rolldownOptions: {
      input: [
        "index.html",
        "order-search/index.html",
        "two-views/index.html",
        "orders/index.html",
        "agent/index.html",
        "react/index.html",
        "erp-review/index.html",
        // Keep bookmarked playground URLs usable on static hosts.
        "consulta/index.html",
        "dos-vistas/index.html",
        "pedidos/index.html",
        "revision-erp/index.html",
      ],
    },
  },
});
