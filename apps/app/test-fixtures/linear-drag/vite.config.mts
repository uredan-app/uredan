import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url));
export default defineConfig({
  root: path("./"),
  resolve: {
    alias: [
      { find: "next/navigation", replacement: path("./navigation.ts") },
      { find: "next/link", replacement: path("./link.tsx") },
      { find: "@/components/authenticated-product-shell", replacement: path("./shell.tsx") },
      { find: "./theme-runtime", replacement: path("./theme.tsx") },
      { find: "@/components/theme-runtime", replacement: path("./theme.tsx") },
      { find: "@", replacement: path("../../src") }
    ]
  },
  plugins: [tailwindcss()],
  css: { postcss: { plugins: [] } },
  server: {
    host: "127.0.0.1",
    port: 3002,
    strictPort: true,
    fs: { allow: [path("../../../../")] }
  }
});
