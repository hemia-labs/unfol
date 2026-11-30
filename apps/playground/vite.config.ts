import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 5183, strictPort: true },
  build: {
    rolldownOptions: {
      input: [
        "index.html",
        "consulta/index.html",
        "dos-vistas/index.html",
        "pedidos/index.html",
        "react/index.html",
      ],
    },
  },
});
