import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5183, strictPort: true },
  build: {
    rolldownOptions: {
      input: [
        "index.html",
        "consulta/index.html",
        "dos-vistas/index.html",
        "pedidos/index.html",
        "react/index.html",
        "revision-erp/index.html",
      ],
    },
  },
});
