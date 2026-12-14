import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { salesAgent } from "./agent-server";

export default defineConfig({
  plugins: [tailwindcss(), salesAgent()],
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
