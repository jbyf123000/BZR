import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function apiPortFromDotenv(projectRoot: string): string {
  try {
    const text = fs.readFileSync(path.join(projectRoot, ".env"), "utf8");
    const match = text.match(/^APP_PORT=(.*)$/m);
    const value = match?.[1]?.trim();
    if (value) return value;
  } catch {
    /* missing .env */
  }
  return "3001";
}

export default defineConfig(({ mode }) => {
  const projectRoot = path.resolve(__dirname, "../..");
  loadEnv(mode, projectRoot, "");
  const apiPort = apiPortFromDotenv(projectRoot);

  return {
    root: __dirname,
    plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg"],
      manifest: {
        name: "班级记忆",
        short_name: "班级记忆",
        description: "班主任 AI 记忆助手",
        start_url: "/",
        display: "standalone",
        background_color: "#f7fcff",
        theme_color: "#1298db",
        orientation: "portrait",
        icons: [
          {
            src: "icon-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "icon-512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
    }),
    ],
    server: {
      host: true,
      port: 5173,
      strictPort: true,
      allowedHosts: true,
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
          ws: true,
          xfwd: true,
          configure(proxy) {
            proxy.on("error", (err, _req, res) => {
              console.error("[vite api proxy]", err.message);
              if (res && "writeHead" in res && !res.headersSent) {
                res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
                res.end(err.message);
              }
            });
          },
        },
      },
    },
  };
});
