import { defineConfig } from "vite";
import { unapprovedPublicContacts } from "../../lib/api-zod/src/contact-email";
import { LEGAL_DOCUMENTS_PUBLISHED, unfinishedLegalPages } from "../../lib/api-zod/src/legal-acceptance";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { readFileSync } from "node:fs";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

const rawPort = process.env.PORT;
const port = rawPort === undefined ? undefined : Number(rawPort);

if (rawPort !== undefined && (Number.isNaN(port) || port <= 0)) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base: basePath,
  plugins: [
    {
      name: "published-legal-contacts",
      buildStart() {
        if (!LEGAL_DOCUMENTS_PUBLISHED) return;
        const pages = readFileSync(path.resolve(import.meta.dirname, "src/pages/legal-pages.tsx"), "utf8");
        const pending = unfinishedLegalPages(pages);
        if (pending.length) throw new Error("Finish review copy before publication: " + pending.join(", "));
      },
      apply: "build",
      configResolved(config) {
        if (!LEGAL_DOCUMENTS_PUBLISHED) return;
        const missing = unapprovedPublicContacts(config.env);
        if (missing.length) throw new Error("Public contacts missing, invalid or different from the approved version: " + missing.join(", "));
      },
    },
    {
      name: "web-release-revision",
      apply: "build",
      transformIndexHtml() {
        const revision = process.env.RENDER_GIT_COMMIT?.toLowerCase();
        if (!revision) return [];
        if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Invalid web release commit");
        return [{ tag: "meta", attrs: { name: "adhikaar-commit", content: revision }, injectTo: "head" }];
      },
    },
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, ".."),
            }),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
