import tailwind from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwind()],
  server: {
    // Publish the final contents even when an editor saves twice in quick succession.
    watch: { awaitWriteFinish: { stabilityThreshold: 75, pollInterval: 15 } },
  },
});
