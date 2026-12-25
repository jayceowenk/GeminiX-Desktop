import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("highlight.js")) return "highlight";
          if (id.includes("react-dom")) return "react-dom";
        },
      },
    },
  },
  plugins: [tailwind()],
  server: { port: 1420, strictPort: true },
});
